import bcrypt from "bcryptjs";
import User from "../models/authModal.js";
import WorkerProfile from "../models/WorkerProfile.js";

const listUsers = async (req, res) => {
  try {
    const { search, isWorker, isVerified, isBlocked, page = 1, limit = 20 } = req.query;
    const query = {};

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
        { phone: { $regex: search, $options: "i" } },
      ];
    }
    if (isWorker === "true") query.isWorker = true;
    if (isWorker === "false") query.isWorker = false;
    if (isVerified === "true") query.isVerified = true;
    if (isVerified === "false") query.isVerified = false;
    if (isBlocked === "true") query.isBlocked = true;
    if (isBlocked === "false") query.isBlocked = { $ne: true };

    const skip = (Number(page) - 1) * Number(limit);
    const [users, total] = await Promise.all([
      User.find(query)
        .select("-password -refreshToken")
        .sort("-createdAt")
        .skip(skip)
        .limit(Number(limit)),
      User.countDocuments(query),
    ]);

    const userIds = users.map((u) => u._id);
    const profiles = userIds.length
      ? await WorkerProfile.find({ user: { $in: userIds } }).select("user")
      : [];
    const profileUserIds = new Set(profiles.map((p) => p.user.toString()));

    const enriched = users.map((u) => {
      const obj = u.toObject();
      obj.hasWorkerProfile = profileUserIds.has(u._id.toString());
      return obj;
    });

    res.status(200).json({
      success: true,
      users: enriched,
      total,
      page: Number(page),
      limit: Number(limit),
    });
  } catch {
    res.status(500).json({ message: "Server error" });
  }
};

const getUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .select("-password -refreshToken")
      .populate("subscription", "name planType price durationDays");
    if (!user) return res.status(404).json({ message: "User not found" });

    const workerProfile = await WorkerProfile.findOne({ user: user._id })
      .select(
        "_id title description hourlyRate experience availability isVerified rating totalReviews age gender location skills images createdAt updatedAt"
      )
      .populate("skills", "name icon");

    res.status(200).json({
      success: true,
      user,
      workerProfile: workerProfile || null,
    });
  } catch {
    res.status(500).json({ message: "Server error" });
  }
};

const createUser = async (req, res) => {
  try {
    const { name, email, password, phone, isWorker, bio, isVerified } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: "Name, email, and password are required" });
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) return res.status(400).json({ message: "Email already exists" });

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      email,
      password: hashedPassword,
      phone,
      isWorker: isWorker ?? false,
      bio,
      isVerified: isVerified ?? false,
      location: {
        type: "Point",
        coordinates: [77.209, 28.6139],
        city: "New Delhi",
        state: "Delhi",
      },
    });

    const safe = user.toObject();
    delete safe.password;
    res.status(201).json({ success: true, user: safe });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: "Duplicate field value" });
    }
    res.status(500).json({ message: "Server error" });
  }
};

const updateUser = async (req, res) => {
  try {
    const { name, email, phone, isWorker, bio, isVerified, password } = req.body;
    const updates = { name, email, phone, isWorker, bio, isVerified };

    Object.keys(updates).forEach((key) => updates[key] === undefined && delete updates[key]);

    if (password) {
      updates.password = await bcrypt.hash(password, 10);
    }

    const user = await User.findByIdAndUpdate(req.params.id, updates, {
      returnDocument: 'after',
      runValidators: true,
    }).select("-password -refreshToken");

    if (!user) return res.status(404).json({ message: "User not found" });
    res.status(200).json({ success: true, user });
  } catch {
    res.status(500).json({ message: "Server error" });
  }
};

const setUserBlocked = async (req, res) => {
  try {
    const { blocked, reason } = req.body;
    const shouldBlock = blocked === true || blocked === "true";

    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: "User not found" });

    user.isBlocked = shouldBlock;
    if (shouldBlock) {
      user.accountBlockReason =
        typeof reason === "string" && reason.trim()
          ? reason.trim()
          : "Blocked by admin";
      user.accountBlockedAt = new Date();
      user.refreshToken = null;
      user.activeSessionId = null;
    } else {
      user.accountBlockReason = null;
      user.accountBlockedAt = null;
    }
    await user.save();

    const safe = user.toObject();
    delete safe.password;
    delete safe.refreshToken;

    res.status(200).json({
      success: true,
      message: shouldBlock ? "User blocked" : "User unblocked",
      user: safe,
    });
  } catch (error) {
    console.error("ADMIN SET USER BLOCKED ERROR 👉", error);
    res.status(500).json({ message: "Server error" });
  }
};

const deleteUser = async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.status(200).json({ success: true, message: "User deleted" });
  } catch {
    res.status(500).json({ message: "Server error" });
  }
};

export { listUsers, getUser, createUser, updateUser, setUserBlocked, deleteUser };
