import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import {
  getStatus,
  getEligibility,
  startDigilockerHandler,
  completeDigilockerHandler,
  sendAadhaarOtpHandler,
  verifyAadhaarAndSubmit,
} from "../controllers/verificationController.js";

const router = express.Router();

router.get("/status", authMiddleware, getStatus);
router.get("/eligibility", authMiddleware, getEligibility);

/** DigiLocker Aadhaar verification */
router.post("/aadhaar/start", authMiddleware, startDigilockerHandler);
router.post("/aadhaar/complete", authMiddleware, completeDigilockerHandler);
router.get("/aadhaar/complete", authMiddleware, completeDigilockerHandler);

/** Legacy aliases (OTP endpoints now map to DigiLocker start/complete). */
router.post("/aadhaar/send-otp", authMiddleware, sendAadhaarOtpHandler);
router.post("/aadhaar/verify", authMiddleware, verifyAadhaarAndSubmit);

export default router;
