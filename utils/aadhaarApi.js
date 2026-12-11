const APITXT_BASE = "https://apitxt.com/api";

function getAuthKey() {
  const authkey = process.env.AADHAAR_API_AUTHKEY;
  if (!authkey) {
    throw new Error("AADHAAR_API_NOT_CONFIGURED");
  }
  return authkey;
}

export function normalizeAadhaarNumber(value) {
  return String(value || "").replace(/\D/g, "");
}

export function isValidAadhaarNumber(value) {
  const digits = normalizeAadhaarNumber(value);
  return /^\d{12}$/.test(digits);
}

export function normalizeMobileNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function isValidMobileNumber(value) {
  return /^\d{10}$/.test(normalizeMobileNumber(value));
}

function getDefaultRedirectUrl() {
  return (
    process.env.DIGILOCKER_REDIRECT_URL ||
    process.env.WEB_SITE_URL ||
    "https://gigseva.com/dashboard.html?digilocker=done"
  );
}

/**
 * Start DigiLocker consent session (APITxT).
 * Returns authorize_url for the user + verification_id for status polling.
 */
export async function startDigilockerSession({
  aadhaarNumber,
  mobileNumber,
  redirectUrl,
  purpose = "verification",
  reqDoctype = ["AADHAAR"],
  dlFlow,
} = {}) {
  const authkey = getAuthKey();
  const body = {
    authkey,
    req_doctype: Array.isArray(reqDoctype) ? reqDoctype : ["AADHAAR"],
    purpose,
    redirect_url: redirectUrl || getDefaultRedirectUrl(),
  };

  const aadhaar = normalizeAadhaarNumber(aadhaarNumber);
  if (aadhaar) body.aadhaar_number = aadhaar;

  const mobile = normalizeMobileNumber(mobileNumber);
  if (mobile) body.mobile_number = mobile;

  if (dlFlow === "signin" || dlFlow === "signup") {
    body.dl_flow = dlFlow;
  }

  const res = await fetch(`${APITXT_BASE}/digilockerStart`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data?.status) {
    throw new Error(data?.message || "Failed to start DigiLocker session");
  }
  return data;
}

/** Poll DigiLocker session until AUTHENTICATED (or error). */
export async function getDigilockerStatus(verificationId) {
  const authkey = getAuthKey();
  const url = new URL(`${APITXT_BASE}/digilockerStatus`);
  url.searchParams.set("authkey", authkey);
  url.searchParams.set("verification_id", String(verificationId || ""));

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data?.status) {
    throw new Error(data?.message || "Failed to fetch DigiLocker status");
  }
  return data;
}

export function extractAadhaarFromDigilocker(apiResult) {
  const docs = apiResult?.data?.documents || {};
  const aadhaar = docs.AADHAAR || docs.ADHAR || null;
  const user = apiResult?.data?.user || {};

  if (!aadhaar || String(aadhaar.status || "").toUpperCase() !== "SUCCESS") {
    return null;
  }

  const uid = String(aadhaar.uid || "").trim();
  const last4 = uid.replace(/\D/g, "").slice(-4);
  const maskedAadhaar = last4
    ? `xxxxxxxx${last4}`
    : aadhaar.masked_aadhaar || null;

  return {
    name: aadhaar.name || user.name || null,
    dob: aadhaar.dob || user.dob || null,
    gender: aadhaar.gender || user.gender || null,
    careOf: aadhaar.care_of || null,
    uidMasked: uid || null,
    maskedAadhaar,
    address: aadhaar.split_address || null,
    photoLink: aadhaar.photo_link || null,
    raw: aadhaar,
  };
}

export function isDigilockerAuthenticated(apiResult) {
  if (Number(apiResult?.status) === 409) return false;
  const stage = String(apiResult?.data?.stage || "").toUpperCase();
  return stage === "AUTHENTICATED" || stage === "COMPLETED" || stage === "SUCCESS";
}

export function isDigilockerAwaitingConsent(apiResult) {
  if (Number(apiResult?.status) === 409) return true;
  const stage = String(apiResult?.data?.stage || "").toUpperCase();
  return stage === "AWAITING_CONSENT" || stage === "PENDING" || stage === "STARTED";
}
