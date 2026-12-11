import User from "../models/authModal.js";
import WorkerProfile from "../models/WorkerProfile.js";
import {
  assertBusinessPlan,
  formatVerificationForClient,
  hasActiveBusinessPlan,
} from "../utils/verificationHelpers.js";
import {
  getDigilockerStatus,
  isDigilockerAuthenticated,
  isDigilockerAwaitingConsent,
  isValidAadhaarNumber,
  isValidMobileNumber,
  normalizeAadhaarNumber,
  normalizeMobileNumber,
  resolveAadhaarFromDigilocker,
  startDigilockerSession,
} from "../utils/aadhaarApi.js";

const DIGILOCKER_SESSION_MS = 20 * 60 * 1000;

const getStatus = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).populate("subscription");
    if (!user) return res.status(404).json({ message: "User not found" });

    res.status(200).json({
      success: true,
      verification: formatVerificationForClient(user),
    });
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

const getEligibility = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).populate("subscription");
    if (!user) return res.status(404).json({ message: "User not found" });

    const eligible = hasActiveBusinessPlan(user);
    let message = "Verification is available for Business plan (₹999) subscribers only.";

    if (user.isVerified) message = "Your account is already verified.";
    else if (user.verification?.status === "pending")
      message = "Your Aadhaar is verified. Admin approval may take up to 24 hours.";
    else if (!eligible) message = "Upgrade to the Business plan to get verified.";
    else message = "Verify your Aadhaar with DigiLocker to submit for admin approval.";

    res.status(200).json({
      success: true,
      eligible,
      message,
      verification: formatVerificationForClient(user),
    });
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

const mapProviderError = (apiResult) => {
  const code = Number(apiResult?.status);
  const message = String(apiResult?.message || "");
  if (code === 105) return "Aadhaar provider auth key is missing";
  if (code === 301) return "Aadhaar verification wallet has insufficient balance";
  if (code === 304) return "Invalid Aadhaar provider credentials or IP restricted";
  if (code === 404) return "DigiLocker session not found. Please start again";
  if (code === 409) return "Complete DigiLocker consent first";
  if (code === 500) return "Aadhaar provider internal error. Try again";
  return message || "Aadhaar verification failed";
};

/** Start DigiLocker consent — returns authorize_url for the client to open. */
const startDigilockerHandler = async (req, res) => {
  try {
    const user = await assertBusinessPlan(req.user.id);

    if (user.isVerified) {
      return res.status(400).json({ message: "Account is already verified" });
    }
    if (user.verification?.status === "pending") {
      return res.status(400).json({ message: "Verification is already pending review" });
    }

    const aadhaarNumber = normalizeAadhaarNumber(req.body?.aadhaar_number);
    if (aadhaarNumber && !isValidAadhaarNumber(aadhaarNumber)) {
      return res.status(400).json({ message: "Enter a valid 12-digit Aadhaar number" });
    }

    const mobileFromBody = normalizeMobileNumber(req.body?.mobile_number);
    const mobile =
      mobileFromBody ||
      (isValidMobileNumber(user.phone) ? normalizeMobileNumber(user.phone) : "");

    if (mobileFromBody && !isValidMobileNumber(mobileFromBody)) {
      return res.status(400).json({ message: "Enter a valid 10-digit mobile number" });
    }

    const redirectUrl =
      typeof req.body?.redirect_url === "string" && req.body.redirect_url.startsWith("https://")
        ? req.body.redirect_url
        : undefined;

    const apiResult = await startDigilockerSession({
      aadhaarNumber: aadhaarNumber || undefined,
      mobileNumber: mobile || undefined,
      redirectUrl,
      purpose: "verification",
      reqDoctype: ["AADHAAR"],
    });

    if (Number(apiResult?.status) !== 200) {
      return res.status(400).json({
        message: mapProviderError(apiResult),
        providerStatus: apiResult?.status,
      });
    }

    const verificationId =
      apiResult?.data?.verification_id || apiResult?.request_id || null;
    const authorizeUrl = apiResult?.data?.authorize_url || null;

    if (!verificationId || !authorizeUrl) {
      return res.status(502).json({ message: "Invalid response from DigiLocker provider" });
    }

    const expiresAt = new Date(Date.now() + DIGILOCKER_SESSION_MS);
    if (!user.verification) user.verification = {};
    user.verification.aadhaarOtpSession = {
      referenceId: verificationId,
      requestId: verificationId,
      authorizeUrl,
      maskedAadhaar: null,
      expiresAt,
      sentAt: new Date(),
    };
    await user.save();

    res.status(200).json({
      success: true,
      message: "DigiLocker session started. Complete consent in the opened window.",
      verificationId,
      authorizeUrl,
      expiresAt,
      userFlow: apiResult?.data?.user_flow || null,
    });
  } catch (error) {
    if (error.message === "NOT_BUSINESS_PLAN") {
      return res.status(403).json({
        message: "Verification is only available for active Business plan subscribers",
      });
    }
    if (error.message === "AADHAAR_API_NOT_CONFIGURED") {
      return res.status(503).json({
        message: "Aadhaar verification is not configured on the server",
      });
    }
    console.error("START DIGILOCKER ERROR", error);
    res.status(500).json({ message: error.message || "Server error" });
  }
};

/**
 * Check DigiLocker status and, when authenticated, submit for admin approval.
 * Clients should poll this after opening authorize_url.
 */
const completeDigilockerHandler = async (req, res) => {
  try {
    const user = await assertBusinessPlan(req.user.id);

    if (user.isVerified) {
      return res.status(400).json({ message: "Account is already verified" });
    }
    if (user.verification?.status === "pending") {
      return res.status(200).json({
        success: true,
        stage: "PENDING_ADMIN",
        message: "Aadhaar verified. Waiting for admin approval.",
        verification: formatVerificationForClient(user),
      });
    }

    const session = user.verification?.aadhaarOtpSession;
    const verificationId =
      String(req.body?.verification_id || req.query?.verification_id || "").trim() ||
      session?.referenceId;

    if (!verificationId) {
      return res.status(400).json({
        message: "Start DigiLocker verification first",
      });
    }

    if (
      session?.expiresAt &&
      new Date(session.expiresAt).getTime() < Date.now() &&
      session.referenceId === verificationId
    ) {
      return res.status(400).json({
        message: "DigiLocker session expired. Please start again",
        stage: "EXPIRED",
      });
    }

    const apiResult = await getDigilockerStatus(verificationId);

    if (isDigilockerAwaitingConsent(apiResult)) {
      return res.status(200).json({
        success: true,
        stage: "AWAITING_CONSENT",
        message: "Waiting for DigiLocker consent. Finish verification in the DigiLocker window.",
        verificationId,
        authorizeUrl: session?.authorizeUrl || null,
      });
    }

    if (Number(apiResult?.status) !== 200 && !isDigilockerAuthenticated(apiResult)) {
      return res.status(400).json({
        message: mapProviderError(apiResult),
        stage: apiResult?.data?.stage || "FAILED",
        providerStatus: apiResult?.status,
      });
    }

    if (!isDigilockerAuthenticated(apiResult)) {
      return res.status(400).json({
        message: "DigiLocker verification is not complete yet",
        stage: apiResult?.data?.stage || "UNKNOWN",
      });
    }

    // Status = AUTHENTICATED only means consent done; Aadhaar fields need digilockerDocument fetch.
    const resolved = await resolveAadhaarFromDigilocker(verificationId, apiResult);
    const aadhaar = resolved?.aadhaar;
    if (!aadhaar) {
      console.error("DIGILOCKER AADHAAR MISSING", {
        verificationId,
        stage: apiResult?.data?.stage,
        issuedFiles: apiResult?.data?.issued_files,
        documentsFetched: apiResult?.data?.documents_fetched,
        eaadhaar: apiResult?.data?.user?.eaadhaar,
        source: resolved?.source,
        providerMessage: resolved?.raw?.message || resolved?.error,
      });
      return res.status(400).json({
        message:
          resolved?.error ||
          "Aadhaar document was not shared successfully from DigiLocker",
        stage: "AUTHENTICATED",
      });
    }

    const addr = aadhaar.address && typeof aadhaar.address === "object" ? aadhaar.address : {};
    const addressFull = [addr.house, addr.street, addr.vtc, addr.dist, addr.state, addr.pincode, addr.country]
      .map((p) => String(p || "").trim())
      .filter(Boolean)
      .join(", ");

    const aadhaarDetails = {
      maskedNumber: aadhaar.maskedAadhaar || aadhaar.uidMasked || null,
      name: aadhaar.name || null,
      dob: aadhaar.dob || null,
      gender: aadhaar.gender || null,
      careOf: aadhaar.careOf || null,
      photoLink: aadhaar.photoLink || null,
      digilockerVerificationId: verificationId,
      address: {
        house: addr.house || null,
        street: addr.street || null,
        vtc: addr.vtc || null,
        dist: addr.dist || null,
        state: addr.state || null,
        pincode: addr.pincode || null,
        country: addr.country || null,
        full: addressFull || null,
      },
    };

    // Persist DigiLocker Aadhaar on the user document (top-level + verification request).
    user.aadhaar = {
      ...aadhaarDetails,
      verifiedAt: new Date(),
    };

    // Keep profile location in sync when DigiLocker address is present.
    if (!user.location) user.location = { type: "Point", coordinates: [0, 0] };
    if (addr.state) user.location.state = String(addr.state);
    if (addr.pincode) user.location.pincode = String(addr.pincode);
    if (addr.vtc || addr.dist) {
      user.location.city = String(addr.vtc || addr.dist);
      user.location.district = String(addr.dist || addr.vtc || "");
    }
    if (addressFull) user.location.address = addressFull;

    user.verification = {
      status: "pending",
      submittedAt: new Date(),
      reviewedAt: null,
      rejectionReason: null,
      maskedAadhaar: aadhaarDetails.maskedNumber,
      aadhaarVerifiedAt: new Date(),
      aadhaarDetails,
      aadhaarOtpSession: null,
      selfieUrl: aadhaar.photoLink || null,
      aadhaarUrl: null,
      panUrl: null,
    };
    user.isVerified = false;
    await user.save();

    res.status(200).json({
      success: true,
      stage: "PENDING_ADMIN",
      message: "Aadhaar verified via DigiLocker. Your request is sent for admin approval (up to 24 hours).",
      verification: formatVerificationForClient(user),
      aadhaar: {
        maskedAadhaar: aadhaarDetails.maskedNumber,
        name: aadhaarDetails.name,
        dob: aadhaarDetails.dob,
        gender: aadhaarDetails.gender,
      },
    });
  } catch (error) {
    if (error.message === "NOT_BUSINESS_PLAN") {
      return res.status(403).json({
        message: "Verification is only available for active Business plan subscribers",
      });
    }
    if (error.message === "AADHAAR_API_NOT_CONFIGURED") {
      return res.status(503).json({
        message: "Aadhaar verification is not configured on the server",
      });
    }
    console.error("COMPLETE DIGILOCKER ERROR", error);
    res.status(500).json({ message: error.message || "Server error" });
  }
};

/** @deprecated Kept as alias — OTP flow replaced by DigiLocker. */
const sendAadhaarOtpHandler = startDigilockerHandler;

/** @deprecated Kept as alias — clients should call /aadhaar/complete. */
const verifyAadhaarAndSubmit = completeDigilockerHandler;

export const approveUserVerification = async (userId) => {
  const user = await User.findById(userId);
  if (!user || user.verification?.status !== "pending") {
    throw new Error("INVALID_PENDING_REQUEST");
  }

  user.isVerified = true;
  user.verification.status = "approved";
  user.verification.reviewedAt = new Date();
  user.verification.rejectionReason = null;
  await user.save();

  await WorkerProfile.findOneAndUpdate({ user: userId }, { isVerified: true });
  return user;
};

export const rejectUserVerification = async (userId, reason) => {
  const user = await User.findById(userId);
  if (!user || user.verification?.status !== "pending") {
    throw new Error("INVALID_PENDING_REQUEST");
  }

  user.isVerified = false;
  user.verification.status = "rejected";
  user.verification.reviewedAt = new Date();
  user.verification.rejectionReason = reason || "Aadhaar could not be verified";
  user.verification.aadhaarOtpSession = null;
  await user.save();

  await WorkerProfile.findOneAndUpdate({ user: userId }, { isVerified: false });
  return user;
};

export {
  getStatus,
  getEligibility,
  startDigilockerHandler,
  completeDigilockerHandler,
  sendAadhaarOtpHandler,
  verifyAadhaarAndSubmit,
};
