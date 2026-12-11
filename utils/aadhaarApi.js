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

/**
 * Fetch a consented document after AUTHENTICATED.
 * Status only lists issued_files — full Aadhaar fields come from this call.
 */
export async function fetchDigilockerDocument(verificationId, doctype = "AADHAAR") {
  const authkey = getAuthKey();
  const type = String(doctype || "AADHAAR").toUpperCase();
  const url = new URL(`${APITXT_BASE}/digilockerDocument/${encodeURIComponent(type)}`);
  url.searchParams.set("authkey", authkey);
  url.searchParams.set("verification_id", String(verificationId || ""));

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data?.status) {
    throw new Error(data?.message || `Failed to fetch DigiLocker ${type} document`);
  }
  return data;
}

/** Whether status response shows Aadhaar was consented / available. */
export function hasAadhaarConsent(statusResult) {
  const data = statusResult?.data || {};
  const items = data?.issued_files?.items || data?.issued_files || [];
  const list = Array.isArray(items) ? items : [];
  const consented = list.some((item) => {
    const key = String(item?.doctype || item?.uri || item?.name || item || "").toUpperCase();
    return key.includes("AADHAAR") || key.includes("ADHAR") || key.includes("UIDAI");
  });
  if (consented) return true;

  const docs = data?.documents || {};
  if (docs.AADHAAR || docs.ADHAR) return true;

  const fetched = data?.documents_fetched || [];
  if (
    Array.isArray(fetched) &&
    fetched.some((d) => String(d).toUpperCase().includes("AADHAAR") || String(d).toUpperCase().includes("ADHAR"))
  ) {
    return true;
  }

  // eaadhaar Y means e-Aadhaar is available in DigiLocker
  if (String(data?.user?.eaadhaar || "").toUpperCase() === "Y") return true;

  return false;
}

function normalizeAadhaarDocPayload(payload, user = {}) {
  if (!payload || typeof payload !== "object") return null;

  // Nested shapes from status or document fetch
  const aadhaar =
    payload.AADHAAR ||
    payload.ADHAR ||
    payload.aadhaar ||
    payload.document ||
    payload.doc ||
    (payload.status || payload.name || payload.uid || payload.dob ? payload : null);

  if (!aadhaar || typeof aadhaar !== "object") return null;

  const status = String(aadhaar.status || payload.status || "").toUpperCase();
  // Document fetch may omit status or use ok/success
  const okStatuses = new Set(["", "SUCCESS", "OK", "AUTHENTICATED", "COMPLETED"]);
  if (status && !okStatuses.has(status) && Number(payload.status) !== 200) {
    return null;
  }

  const uid = String(aadhaar.uid || aadhaar.masked_aadhaar || aadhaar.aadhaar || "").trim();
  const last4 = uid.replace(/\D/g, "").slice(-4);
  const maskedAadhaar = last4
    ? `xxxxxxxx${last4}`
    : aadhaar.masked_aadhaar || aadhaar.maskedAadhaar || null;

  const name = aadhaar.name || user.name || null;
  if (!name && !maskedAadhaar && !aadhaar.dob && !user.dob) {
    return null;
  }

  return {
    name,
    dob: aadhaar.dob || user.dob || null,
    gender: aadhaar.gender || user.gender || null,
    careOf: aadhaar.care_of || aadhaar.careOf || null,
    uidMasked: uid || null,
    maskedAadhaar,
    address: aadhaar.split_address || aadhaar.address || null,
    photoLink: aadhaar.photo_link || aadhaar.photo || null,
    raw: aadhaar,
  };
}

export function extractAadhaarFromDigilocker(apiResult) {
  const data = apiResult?.data || {};
  const user = data.user || {};
  const docs = data.documents || {};

  return (
    normalizeAadhaarDocPayload(docs, user) ||
    normalizeAadhaarDocPayload(data, user) ||
    normalizeAadhaarDocPayload(apiResult, user)
  );
}

/**
 * After AUTHENTICATED: pull Aadhaar from status docs, else fetch digilockerDocument/AADHAAR.
 */
export async function resolveAadhaarFromDigilocker(verificationId, statusResult) {
  const fromStatus = extractAadhaarFromDigilocker(statusResult);
  if (fromStatus?.name || fromStatus?.maskedAadhaar) {
    return { aadhaar: fromStatus, source: "status" };
  }

  if (!hasAadhaarConsent(statusResult)) {
    const eaadhaar = String(statusResult?.data?.user?.eaadhaar || "").toUpperCase();
    if (eaadhaar === "N") {
      return {
        aadhaar: null,
        source: null,
        error:
          "e-Aadhaar is not available in DigiLocker for this account. Pull Aadhaar into DigiLocker, then try again.",
      };
    }
    return {
      aadhaar: null,
      source: null,
      error:
        "Aadhaar was not shared on DigiLocker. Start again and allow Aadhaar when DigiLocker asks for consent.",
    };
  }

  const docResult = await fetchDigilockerDocument(verificationId, "AADHAAR");
  if (Number(docResult?.status) !== 200 && !extractAadhaarFromDigilocker(docResult)) {
    // Some responses use ADHAR alias
    const alt = await fetchDigilockerDocument(verificationId, "ADHAR").catch(() => null);
    const fromAlt = alt ? extractAadhaarFromDigilocker(alt) : null;
    if (fromAlt) return { aadhaar: fromAlt, source: "document", raw: alt };

    return {
      aadhaar: null,
      source: "document",
      error: mapDocFetchError(docResult),
      raw: docResult,
    };
  }

  const fromDoc = extractAadhaarFromDigilocker(docResult);
  if (fromDoc) return { aadhaar: fromDoc, source: "document", raw: docResult };

  // Fall back to user profile on status if document body is empty but consent + user exist
  const user = statusResult?.data?.user || {};
  if (user.name) {
    return {
      aadhaar: {
        name: user.name,
        dob: user.dob || null,
        gender: user.gender || null,
        careOf: null,
        uidMasked: null,
        maskedAadhaar: null,
        address: null,
        photoLink: null,
        raw: user,
      },
      source: "user",
    };
  }

  return {
    aadhaar: null,
    source: "document",
    error: "Aadhaar document was not shared successfully from DigiLocker",
    raw: docResult,
  };
}

function mapDocFetchError(apiResult) {
  const code = Number(apiResult?.status);
  const message = String(apiResult?.message || "");
  if (code === 409) return "Complete DigiLocker consent first, then try again";
  if (code === 404) return "DigiLocker session not found. Please start again";
  return message || "Could not fetch Aadhaar from DigiLocker. Please start again.";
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
