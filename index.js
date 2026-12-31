import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import authRoutes from "./routes/authRoutes.js";
import workerRoutes from "./routes/workerRoutes.js";
import jobRoutes from "./routes/jobRoutes.js";
import applicationRoutes from "./routes/applicationRoutes.js";
import categoryRoutes from "./routes/categoryRoutes.js";
import savedRoutes from "./routes/savedRoutes.js";
import subscriptionRoutes from "./routes/subscriptionRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import verificationRoutes from "./routes/verificationRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import callRequestRoutes from "./routes/callRequestRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import locationRoutes from "./routes/locationRoutes.js";
import mediaRoutes from "./routes/mediaRoutes.js";
import rewriteMediaUrls from "./middleware/rewriteMediaUrls.js";
import connectDB from "./utils/db.js";
import { warmUpModeration } from "./utils/contentModeration.js";
import { startUnreadChatReminders } from "./utils/unreadChatReminders.js";
// import { seedCategories } from "./controllers/categoryController.js";
// import { seedAdmin } from "./utils/seedAdmin.js";

const app = express();
app.set("trust proxy", 1);

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // limit each IP to 100 requests per windowMs
});

app.use(
  cors({
    origin: true, // reflect request origin (localhost:8081, Expo, etc.)
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "ngrok-skip-browser-warning",
      "X-Requested-With",
    ],
  })
);
app.use(express.json());
app.use(rewriteMediaUrls);

app.get("/health", (req, res) => {
    res.send("OK");
});

app.use("/api/auth", authRoutes);
app.use("/api/worker", workerRoutes);
app.use("/api/job", jobRoutes);
app.use("/api/saved", savedRoutes);
app.use("/api/application", applicationRoutes);
app.use("/api/category", categoryRoutes);
app.use("/api/subscription", subscriptionRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/verification", verificationRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/call-request", callRequestRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/location", locationRoutes);
app.use("/api/media", mediaRoutes);

const PORT = process.env.PORT || 4000;

app.listen(PORT, async () => {
    await connectDB();
    console.log(`Server is running on port ${PORT}`);
    warmUpModeration();
    startUnreadChatReminders();
});
