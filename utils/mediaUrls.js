import { parseS3KeyFromUrl, s3UrlForKey } from "./s3.js";

const MEDIA_FIELDS = new Set(["profilePicture", "mediaUrl", "bannerUrl", "imageUrl"]);

export function isCloudinaryUrl(url) {
  return typeof url === "string" && /cloudinary\.com/i.test(url);
}

export function mediaBaseUrl(req) {
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim();
  const forwardedHost = String(req.headers["x-forwarded-host"] || "")
    .split(",")[0]
    .trim();
  const proto = forwardedProto || req.protocol || "http";
  const host = forwardedHost || req.headers.host;
  return `${proto}://${host}`;
}

export function mediaKeyFromUrl(url) {
  if (!url || typeof url !== "string") return null;

  const s3Key = parseS3KeyFromUrl(url);
  if (s3Key?.startsWith("ny24/")) return s3Key;

  try {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/api/media")) {
      const key = parsed.searchParams.get("key");
      if (key?.startsWith("ny24/") && !key.includes("..")) return key;
    }
  } catch {
    return null;
  }

  return null;
}

export function canonicalMediaUrl(url) {
  if (!url || typeof url !== "string") return url;
  const key = mediaKeyFromUrl(url);
  if (key) return s3UrlForKey(key);
  return url;
}

export function toClientMediaUrl(url, baseUrl) {
  if (!url || typeof url !== "string") return url ?? null;
  if (isCloudinaryUrl(url)) return null;

  const key = mediaKeyFromUrl(url);
  if (key) {
    return `${baseUrl}/api/media?key=${encodeURIComponent(key)}`;
  }

  return url;
}

function rewriteValue(value, baseUrl) {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteValue(item, baseUrl));
  }
  if (!value || typeof value !== "object") return value;

  const next = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "images" && Array.isArray(item)) {
      next[key] = item
        .map((url) => toClientMediaUrl(url, baseUrl))
        .filter((url) => typeof url === "string" && url);
      continue;
    }
    if (MEDIA_FIELDS.has(key)) {
      next[key] = toClientMediaUrl(item, baseUrl);
      continue;
    }
    next[key] = rewriteValue(item, baseUrl);
  }
  return next;
}

export function rewriteMediaPayload(body, baseUrl) {
  if (body == null || typeof body !== "object") return body;
  return rewriteValue(JSON.parse(JSON.stringify(body)), baseUrl);
}
