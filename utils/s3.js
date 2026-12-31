import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "crypto";

function getS3Client() {
  const accessKeyId = String(process.env.AWS_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(process.env.AWS_SECRET_ACCESS_KEY || "").trim();
  if (!accessKeyId || !secretAccessKey) {
    throw new Error("AWS_CREDENTIALS_MISSING");
  }
  return new S3Client({
    region: process.env.AWS_REGION || "ap-south-1",
    credentials: { accessKeyId, secretAccessKey },
  });
}

export function isS3Configured() {
  return !!(
    process.env.AWS_ACCESS_KEY_ID &&
    process.env.AWS_SECRET_ACCESS_KEY &&
    process.env.AWS_S3_BUCKET
  );
}

export async function uploadVideoToS3(buffer, mimetype, userId) {
  const bucket = process.env.AWS_S3_BUCKET;
  const region = process.env.AWS_REGION || "ap-south-1";
  if (!bucket) throw new Error("AWS_S3_BUCKET_MISSING");

  const ext = mimetype?.includes("quicktime") ? "mov" : "mp4";
  const key = `videos/${userId}/${randomUUID()}.${ext}`;
  const client = getS3Client();

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: mimetype || "video/mp4",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  const url = `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
  return { url, key };
}

export function parseS3KeyFromUrl(url) {
  if (!url || typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes("amazonaws.com")) return null;
    return decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  } catch {
    return null;
  }
}

export async function getVideoObjectFromS3(storedUrl, rangeHeader) {
  const key = parseS3KeyFromUrl(storedUrl);
  if (!key) {
    throw new Error("INVALID_VIDEO_URL");
  }

  return getObjectFromS3(key, rangeHeader);
}

export function s3UrlForKey(key) {
  const bucket = process.env.AWS_S3_BUCKET;
  const region = process.env.AWS_REGION || "ap-south-1";
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
}

export async function uploadMediaToS3(buffer, { folder, userId, contentType, extension }) {
  const bucket = process.env.AWS_S3_BUCKET;
  if (!bucket) throw new Error("AWS_S3_BUCKET_MISSING");

  const safeExt = String(extension || "bin").replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  const key = `ny24/${folder}/${userId}/${randomUUID()}.${safeExt}`;
  const client = getS3Client();

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType || "application/octet-stream",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  return s3UrlForKey(key);
}

export async function getObjectFromS3(key, rangeHeader) {
  const bucket = process.env.AWS_S3_BUCKET;
  const client = getS3Client();
  const params = {
    Bucket: bucket,
    Key: key,
  };

  if (rangeHeader) {
    params.Range = rangeHeader;
  }

  return client.send(new GetObjectCommand(params));
}

export function extensionForMedia(mimetype, originalName = "") {
  const mime = String(mimetype || "").toLowerCase();
  const fromName = String(originalName || "").split(".").pop()?.toLowerCase();
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  if (mime === "image/heic" || mime === "image/heif") return "jpg";
  if (mime === "audio/mpeg") return "mp3";
  if (mime === "audio/mp4" || mime === "audio/m4a" || mime === "audio/x-m4a") return "m4a";
  if (mime === "audio/wav" || mime === "audio/x-wav") return "wav";
  if (mime === "audio/webm" || mime === "video/webm") return "webm";
  if (mime === "application/pdf") return "pdf";
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  return "bin";
}
