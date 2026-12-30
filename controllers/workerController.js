import mongoose from "mongoose";
import WorkerProfile from "../models/WorkerProfile.js";
import User from "../models/authModal.js";
import Category from "../models/Category.js";
import {
  distanceKm,
  hasValidCoordinates,
  resolveWorkerCoordinates,
} from "../utils/distance.js";
import { buildPage, getPageParams } from "../utils/pagination.js";

const escapeRegex = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeSkillIds = (skills) => {
  if (!skills) return [];
  const list = Array.isArray(skills) ? skills : [skills];
  const unique = new Set();

  for (const item of list) {
    const raw = typeof item === "object" && item?._id ? String(item._id) : String(item);
    if (mongoose.Types.ObjectId.isValid(raw)) {
      unique.add(raw);
    }
  }

  return Array.from(unique).map((id) => new mongoose.Types.ObjectId(id));
};

const AGE_MIN = 18;

const normalizeAge = (age) => {
  if (age === undefined || age === null || age === "") return undefined;
  const n = Number(age);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(AGE_MIN, Math.trunc(n));
};

const assertAgeAtLeast18 = (age, res) => {
  if (age === undefined || age === null || age === "") return true;
  const n = Number(age);
  if (!Number.isFinite(n) || n < AGE_MIN) {
    res.status(400).json({ message: `Age must be ${AGE_MIN} or older` });
    return false;
  }
  return true;
};

const WORKER_TITLE_MAX = 21;
/** Letters + spaces only (Latin + Devanagari). */
const WORKER_TITLE_PATTERN = /^[\p{L}\s]+$/u;

const isTitleTooLong = (title) =>
  typeof title === "string" && title.trim().length > WORKER_TITLE_MAX;

const isTitleInvalid = (title) => {
  if (typeof title !== "string") return false;
  const trimmed = title.trim();
  if (!trimmed) return false;
  return !WORKER_TITLE_PATTERN.test(trimmed);
};

const TITLE_TOO_LONG_MESSAGE = `Title must be at most ${WORKER_TITLE_MAX} characters`;
const TITLE_INVALID_MESSAGE =
  "Title can only contain letters and spaces (no numbers or special characters)";

const createWorkerProfile = async (req, res) => {
  try {
    const userId = req.user.id;
    const { 
      title,
      description,
      skills,
      experience, 
      hourlyRate, 
      location,
      age,
      gender,
      interestedInLongDistance
    } = req.body;

    const existingProfile = await WorkerProfile.findOne({ user: userId });
    if (existingProfile) {
      return res.status(400).json({ message: "Worker profile already exists" });
    }

    if (isTitleTooLong(title)) {
      return res.status(400).json({ message: TITLE_TOO_LONG_MESSAGE });
    }
    if (isTitleInvalid(title)) {
      return res.status(400).json({ message: TITLE_INVALID_MESSAGE });
    }

    const skillIds = normalizeSkillIds(skills);
    if (skillIds.length === 0) {
      return res.status(400).json({ message: "At least one skill is required" });
    }

    if (!assertAgeAtLeast18(age, res)) return;

    const workerProfile = await WorkerProfile.create({
      user: userId,
      title: typeof title === "string" ? title.trim() : title,
      description,
      skills: skillIds,
      experience,
      hourlyRate,
      location,
      age: normalizeAge(age),
      gender,
      interestedInLongDistance
    });

    // Update User status
    await User.findByIdAndUpdate(userId, { isWorker: true });

    res.status(201).json({
      success: true,
      message: "Worker profile created successfully",
      profile: workerProfile
    });
  } catch (error) {
    console.error("CREATE WORKER PROFILE ERROR 👉", error);
    res.status(500).json({ message: "Server error" });
  }
};

const getWorkers = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      category,
      city,
      search,
      minPrice,
      maxPrice,
      gender,
      interestedInLongDistance,
      minAge,
      maxAge,
      verifiedOnly,
    } = req.query;
    
    let query = {
      user: { $ne: userId },
    };

    if (category && mongoose.Types.ObjectId.isValid(category)) {
      query.skills = { $in: [new mongoose.Types.ObjectId(category)] };
    }
    if (city) {
      query["location.city"] = new RegExp(escapeRegex(city), "i");
    }

    if (search && String(search).trim()) {
      const searchRegex = new RegExp(escapeRegex(String(search).trim()), "i");
      const [matchingCategories, matchingUsers] = await Promise.all([
        Category.find({ name: searchRegex }).select("_id"),
        User.find({ name: searchRegex, isWorker: true }).select("_id").lean(),
      ]);
      const categoryIds = matchingCategories.map((c) => c._id);

      const searchOr = [
        { title: searchRegex },
        { description: searchRegex },
        { "location.city": searchRegex },
        { "location.state": searchRegex },
        { "location.country": searchRegex },
        { "location.district": searchRegex },
        { "location.address": searchRegex },
        { "location.pincode": searchRegex },
      ];

      if (categoryIds.length > 0) {
        searchOr.push({ skills: { $in: categoryIds } });
      }
      if (matchingUsers.length > 0) {
        searchOr.push({ user: { $in: matchingUsers.map((u) => u._id) } });
      }

      query.$and = [...(query.$and || []), { $or: searchOr }];
    }

    // Price Filter
    if (minPrice || maxPrice) {
      query.hourlyRate = {};
      if (minPrice) query.hourlyRate.$gte = Number(minPrice);
      if (maxPrice) query.hourlyRate.$lte = Number(maxPrice);
    }

    // Gender Filter
    if (gender) {
      query.gender = gender;
    }

    // Long Distance Filter
    if (interestedInLongDistance === 'true') {
      query.interestedInLongDistance = true;
    }

    // Age Filter
    if (minAge || maxAge) {
      query.age = {};
      if (minAge) query.age.$gte = Math.max(AGE_MIN, Number(minAge));
      if (maxAge) query.age.$lte = Math.max(AGE_MIN, Number(maxAge));
    }

    // The blue tick is the linked user's verified badge.
    if (verifiedOnly === "true" || verifiedOnly === true) {
      const verifiedUsers = await User.find({ isVerified: true, isWorker: true })
        .select("_id")
        .lean();
      query.user = { $ne: userId, $in: verifiedUsers.map((user) => user._id) };
    }
    
    // Rank on a light projection and load full profiles only for the returned slice.
    const [currentUser, workersRaw] = await Promise.all([
      User.findById(userId).select("location").lean(),
      WorkerProfile.find(query)
        .select("user title location.coordinates location.state")
        .populate({ path: "user", select: "name location.coordinates location.state" })
        .lean(),
    ]);

    const userCoords = currentUser?.location?.coordinates;
    const hasUserCoords = hasValidCoordinates(userCoords);

    const queryLat = req.query.lat != null ? Number(req.query.lat) : null;
    const queryLng = req.query.lng != null ? Number(req.query.lng) : null;
    const browseLat = Number.isFinite(queryLat)
      ? queryLat
      : hasUserCoords
        ? userCoords[1]
        : null;
    const browseLng = Number.isFinite(queryLng)
      ? queryLng
      : hasUserCoords
        ? userCoords[0]
        : null;
    const hasBrowseCoords = Number.isFinite(browseLat) && Number.isFinite(browseLng);

    const normalizeState = (value) => String(value || "").trim().toLowerCase();
    const viewerState = city
      ? ""
      : normalizeState(req.query.userState || currentUser?.location?.state);

    // Worker profiles are never featured — only job posts can be. Same-state workers
    // come first, nearest first; other states follow once that group is exhausted.
    const ranked = workersRaw
      .filter((w) => w.user?._id)
      .map((w) => {
        const coords = resolveWorkerCoordinates(w);
        const km =
          hasBrowseCoords && hasValidCoordinates(coords)
            ? distanceKm(browseLat, browseLng, coords[1], coords[0])
            : null;
        const state = normalizeState(w.location?.state || w.user?.location?.state);

        return {
          id: w._id,
          name: String(w.user.name || w.title || ""),
          distanceKm: km == null ? null : Math.round(km * 10) / 10,
          sameState: Boolean(viewerState) && state === viewerState,
        };
      });

    ranked.sort((a, b) => {
      if (viewerState && a.sameState !== b.sameState) return a.sameState ? -1 : 1;
      const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
      const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id));
    });

    const sameStateTotal = viewerState ? ranked.filter((w) => w.sameState).length : ranked.length;

    const pageParams = getPageParams(req.query);
    const legacyLimit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200);
    const slice = pageParams
      ? ranked.slice(pageParams.skip, pageParams.skip + pageParams.limit)
      : ranked.slice(0, legacyLimit);

    const profiles = slice.length
      ? await WorkerProfile.find({ _id: { $in: slice.map((w) => w.id) } })
          .select("-__v")
          .populate({
            path: "user",
            select: "name email phone profilePicture isVerified location",
          })
          .populate("skills", "name")
          .lean()
      : [];
    const profileById = new Map(profiles.map((p) => [String(p._id), p]));

    const workers = slice
      .filter((w) => profileById.has(String(w.id)))
      .map((w) => ({
        ...profileById.get(String(w.id)),
        distanceKm: w.distanceKm,
        isFeatured: false,
        sameState: viewerState ? w.sameState : true,
      }));

    if (!pageParams) {
      return res.status(200).json(workers);
    }

    res.status(200).json({
      ...buildPage(workers, ranked.length, pageParams),
      sameStateTotal,
    });
  } catch (error) {
    console.error("GET WORKERS ERROR 👉", error);
    res.status(500).json({ message: "Server error" });
  }
};

const getMyWorkerProfile = async (req, res) => {
  try {
    const userId = req.user.id;
    const profile = await WorkerProfile.findOne({ user: userId })
      .populate("user", "name isVerified")
      .populate("skills", "name icon");

    if (!profile) {
      return res.status(404).json({ message: "Worker profile not found" });
    }

    res.status(200).json({
      success: true,
      profile
    });
  } catch (error) {
    console.error("GET MY WORKER PROFILE ERROR 👉", error);
    res.status(500).json({ message: "Server error" });
  }
};

const updateWorkerProfile = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      title,
      description,
      skills,
      experience,
      hourlyRate,
      location,
      availability,
      age,
      gender,
      interestedInLongDistance,
    } = req.body;

    if (isTitleTooLong(title)) {
      return res.status(400).json({ message: TITLE_TOO_LONG_MESSAGE });
    }
    if (title !== undefined && isTitleInvalid(title)) {
      return res.status(400).json({ message: TITLE_INVALID_MESSAGE });
    }

    const updates = {};

    if (title !== undefined) updates.title = typeof title === "string" ? title.trim() : title;
    if (description !== undefined) updates.description = description;
    if (experience !== undefined) updates.experience = experience;
    if (hourlyRate !== undefined) updates.hourlyRate = hourlyRate;
    if (location !== undefined) updates.location = location;
    if (availability !== undefined) updates.availability = availability;
    if (gender !== undefined) updates.gender = gender;
    if (interestedInLongDistance !== undefined) {
      updates.interestedInLongDistance = interestedInLongDistance;
    }

    if (skills !== undefined) {
      const skillIds = normalizeSkillIds(skills);
      if (skillIds.length === 0) {
        return res.status(400).json({ message: "At least one skill is required" });
      }
      updates.skills = skillIds;
    }

    if (age !== undefined) {
      if (!assertAgeAtLeast18(age, res)) return;
      updates.age = normalizeAge(age);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "No fields to update" });
    }

    const profile = await WorkerProfile.findOneAndUpdate(
      { user: userId },
      { $set: updates },
      { returnDocument: 'after' }
    ).populate("skills", "name icon");

    if (!profile) {
      return res.status(404).json({ message: "Worker profile not found" });
    }

    res.status(200).json({
      success: true,
      message: "Worker profile updated successfully",
      profile
    });
  } catch (error) {
    console.error("UPDATE WORKER PROFILE ERROR 👉", error);
    res.status(500).json({ message: "Server error" });
  }
};

const getWorkerById = async (req, res) => {
  try {
    const { id } = req.params;
    const profile = await WorkerProfile.findById(id)
      .populate("user", "name email phone profilePicture isVerified")
      .populate("skills", "name icon");

    if (!profile) {
      return res.status(404).json({ message: "Worker profile not found" });
    }

    res.status(200).json(profile);
  } catch (error) {
    console.error("GET WORKER BY ID ERROR 👉", error);
    res.status(500).json({ message: "Server error" });
  }
};

export { createWorkerProfile, getWorkers, getMyWorkerProfile, updateWorkerProfile, getWorkerById };
