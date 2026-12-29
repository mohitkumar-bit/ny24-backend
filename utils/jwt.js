import jwt from "jsonwebtoken";

if (!process.env.JWT_ACCESS_SECRET || !process.env.JWT_REFRESH_SECRET) {
  throw new Error("JWT secrets are not defined");
}

/* ACCESS TOKEN (short-lived) */
const generateAccessToken = (payload) => {
  return jwt.sign(payload, process.env.JWT_ACCESS_SECRET, {
    expiresIn: "15m",
    algorithm: "HS256",
  });
};

/* REFRESH TOKEN (long-lived) — sets how long a user stays signed in */
const SESSION_TTL = "365d";
const SESSION_TTL_SECONDS = 365 * 24 * 60 * 60;

const generateRefreshToken = (payload) => {
  return jwt.sign(payload, process.env.JWT_REFRESH_SECRET, {
    expiresIn: SESSION_TTL,
    algorithm: "HS256",
  });
};

/* VERIFY ACCESS TOKEN */
const verifyAccessToken = (token) => {
  try {
    return jwt.verify(token, process.env.JWT_ACCESS_SECRET);
  } catch (error) {
    throw new Error("Invalid or expired access token");
  }
};

/* VERIFY REFRESH TOKEN */
const verifyRefreshToken = (token) => {
  try {
    // Measured from issue time so sessions created with the older 7-day expiry also last a year.
    const decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET, {
      ignoreExpiration: true,
    });
    const ageSeconds = Math.floor(Date.now() / 1000) - decoded.iat;
    if (!Number.isFinite(ageSeconds) || ageSeconds > SESSION_TTL_SECONDS) {
      throw new Error("Session expired");
    }
    return decoded;
  } catch (error) {
    throw new Error("Invalid or expired refresh token");
  }
};

export { generateAccessToken, generateRefreshToken, verifyAccessToken, verifyRefreshToken };
