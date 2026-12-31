import { getObjectFromS3 } from "../utils/s3.js";

export async function streamMedia(req, res) {
  const key = String(req.query.key || "");
  if (!key.startsWith("ny24/") || key.includes("..")) {
    return res.status(400).json({ message: "Invalid media key" });
  }

  try {
    const rangeHeader = req.headers.range;
    const object = await getObjectFromS3(key, rangeHeader);
    const contentType = object.ContentType || "application/octet-stream";

    if (rangeHeader && object.ContentRange) {
      res.status(206);
      res.setHeader("Content-Range", object.ContentRange);
    } else {
      res.status(200);
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "public, max-age=86400");
    if (object.ContentLength != null) {
      res.setHeader("Content-Length", String(object.ContentLength));
    }

    if (typeof object.Body?.pipe === "function") {
      object.Body.pipe(res);
      return;
    }

    const bytes = await object.Body.transformToByteArray();
    res.end(Buffer.from(bytes));
  } catch (error) {
    if (error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404) {
      return res.status(404).json({ message: "Media not found" });
    }
    console.error("MEDIA STREAM ERROR 👉", error);
    if (!res.headersSent) {
      return res.status(500).json({ message: "Failed to load media" });
    }
  }
}
