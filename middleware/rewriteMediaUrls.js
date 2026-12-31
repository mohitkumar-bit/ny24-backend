import { mediaBaseUrl, rewriteMediaPayload } from "../utils/mediaUrls.js";

export default function rewriteMediaUrls(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = (body) => originalJson(rewriteMediaPayload(body, mediaBaseUrl(req)));
  next();
}
