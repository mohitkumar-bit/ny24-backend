import express from "express";
import rateLimit from "express-rate-limit";
import authMiddleware from "../middleware/authMiddleware.js";
import {
  autocompletePlaces,
  getPlaceDetails,
  reverseGeocode,
} from "../controllers/locationController.js";

const router = express.Router();

const placesLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: (req) => String(req.user.id),
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many location searches. Please wait a moment." },
});

router.use(authMiddleware, placesLimiter);

router.get("/autocomplete", autocompletePlaces);
router.get("/reverse", reverseGeocode);
router.get("/places/:placeId", getPlaceDetails);

export default router;
