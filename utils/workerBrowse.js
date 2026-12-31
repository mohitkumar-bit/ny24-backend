import WorkerProfile from "../models/WorkerProfile.js";
import User from "../models/authModal.js";
import {
  distanceKm,
  hasValidCoordinates,
  resolveWorkerCoordinates,
} from "./distance.js";

const escapeRegex = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Canonical state name -> stored spellings seen in worker profiles. */
const STATE_ALIASES = {
  "andhra pradesh": ["andhra pradesh", "ap"],
  "arunachal pradesh": ["arunachal pradesh"],
  assam: ["assam"],
  bihar: ["bihar"],
  chandigarh: ["chandigarh"],
  chhattisgarh: ["chhattisgarh", "chattisgarh", "cg"],
  delhi: ["delhi", "new delhi", "nct of delhi"],
  goa: ["goa"],
  gujarat: ["gujarat", "gujrat"],
  haryana: ["haryana"],
  "himachal pradesh": ["himachal pradesh", "hp"],
  "jammu and kashmir": ["jammu and kashmir", "jammu & kashmir", "j&k"],
  jharkhand: ["jharkhand"],
  karnataka: ["karnataka"],
  kerala: ["kerala"],
  "madhya pradesh": ["madhya pradesh", "mp"],
  maharashtra: ["maharashtra", "maharastra"],
  manipur: ["manipur"],
  meghalaya: ["meghalaya"],
  mizoram: ["mizoram"],
  nagaland: ["nagaland"],
  odisha: ["odisha", "orissa"],
  puducherry: ["puducherry", "pondicherry"],
  punjab: ["punjab"],
  rajasthan: ["rajasthan", "rajsthan"],
  sikkim: ["sikkim"],
  "tamil nadu": ["tamil nadu", "tamilnadu", "tn"],
  telangana: ["telangana"],
  tripura: ["tripura"],
  "uttar pradesh": ["uttar pradesh", "uttarpradesh", "up"],
  uttarakhand: ["uttarakhand", "uttaranchal"],
  "west bengal": ["west bengal", "westbengal", "wb"],
};

const STATE_CENTROIDS = {
  "andhra pradesh": [15.91, 79.74],
  "arunachal pradesh": [28.22, 94.73],
  assam: [26.2, 92.94],
  bihar: [25.1, 85.31],
  chandigarh: [30.73, 76.78],
  chhattisgarh: [21.28, 81.87],
  delhi: [28.61, 77.21],
  goa: [15.3, 74.12],
  gujarat: [22.26, 71.19],
  haryana: [29.06, 76.09],
  "himachal pradesh": [31.1, 77.17],
  "jammu and kashmir": [33.78, 76.58],
  jharkhand: [23.61, 85.28],
  karnataka: [15.32, 75.71],
  kerala: [10.85, 76.27],
  "madhya pradesh": [22.97, 78.66],
  maharashtra: [19.75, 75.71],
  manipur: [24.66, 93.91],
  meghalaya: [25.47, 91.37],
  mizoram: [23.16, 92.94],
  nagaland: [26.16, 94.56],
  odisha: [20.95, 85.1],
  puducherry: [11.94, 79.81],
  punjab: [31.15, 75.34],
  rajasthan: [27.02, 74.22],
  sikkim: [27.53, 88.51],
  "tamil nadu": [11.13, 78.66],
  telangana: [18.11, 79.02],
  tripura: [23.94, 91.99],
  "uttar pradesh": [26.85, 80.91],
  uttarakhand: [30.07, 79.02],
  "west bengal": [22.99, 87.85],
};

const ALIAS_TO_STATE = new Map();
for (const [state, aliases] of Object.entries(STATE_ALIASES)) {
  for (const alias of aliases) ALIAS_TO_STATE.set(alias, state);
}

export function canonicalState(value) {
  const key = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return ALIAS_TO_STATE.get(key) || key;
}

function stateMatchers(canonical) {
  const names = STATE_ALIASES[canonical] || [canonical];
  return names.map((name) => ({
    "location.state": new RegExp(`^\\s*${escapeRegex(name)}\\s*$`, "i"),
  }));
}

const EMPTY_STATE = {
  $or: [
    { "location.state": { $exists: false } },
    { "location.state": null },
    { "location.state": "" },
    { "location.state": /^\s*$/ },
  ],
};

function withQuery(query, extra) {
  return { $and: [query, extra] };
}

function shuffleKey(id, seed) {
  const text = `${seed}:${id}`;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function stateDistanceKm(canonical, lat, lng) {
  const point = STATE_CENTROIDS[canonical];
  if (!point || !Number.isFinite(lat) || !Number.isFinite(lng)) return Number.POSITIVE_INFINITY;
  return distanceKm(lat, lng, point[0], point[1]);
}

async function loadLightWorkers(filter) {
  const workers = await WorkerProfile.find(filter)
    .select("user title location.coordinates location.state location.city")
    .lean();
  const needsUser = workers.filter(
    (worker) =>
      !canonicalState(worker.location?.state) ||
      !hasValidCoordinates(worker.location?.coordinates)
  );
  if (needsUser.length === 0) return workers;

  const users = await User.find({ _id: { $in: needsUser.map((worker) => worker.user) } })
    .select("name location.coordinates location.state location.city")
    .lean();
  const userById = new Map(users.map((user) => [String(user._id), user]));
  return workers.map((worker) => ({
    ...worker,
    userDoc: userById.get(String(worker.user)),
  }));
}

function workerState(worker) {
  return canonicalState(worker.location?.state || worker.userDoc?.location?.state);
}

function cityKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function withDistance(workers, lat, lng, viewerCity = "") {
  const hasOrigin = Number.isFinite(lat) && Number.isFinite(lng);
  const city = cityKey(viewerCity);
  return workers
    .filter((worker) => worker.user)
    .map((worker) => {
      const coords = resolveWorkerCoordinates({
        location: worker.location,
        user: worker.userDoc,
      });
      const km =
        hasOrigin && hasValidCoordinates(coords)
          ? Math.round(distanceKm(lat, lng, coords[1], coords[0]) * 10) / 10
          : null;
      const workerCity = cityKey(worker.location?.city || worker.userDoc?.location?.city);
      return {
        id: worker._id,
        distanceKm: km,
        sameState: true,
        sameCity: Boolean(city) && workerCity === city,
      };
    })
    .sort((a, b) => {
      if (city && a.sameCity !== b.sameCity) return a.sameCity ? -1 : 1;
      const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
      const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return String(a.id).localeCompare(String(b.id));
    });
}

async function sameStateWorkers(query, viewerState, lat, lng, viewerCity) {
  const [matched, unknown] = await Promise.all([
    loadLightWorkers(withQuery(query, { $or: stateMatchers(viewerState) })),
    loadLightWorkers(withQuery(query, EMPTY_STATE)),
  ]);
  const recovered = unknown.filter((worker) => workerState(worker) === viewerState);
  const seen = new Set();
  const workers = [];
  for (const worker of [...matched, ...recovered]) {
    const id = String(worker._id);
    if (seen.has(id)) continue;
    seen.add(id);
    workers.push(worker);
  }

  return withDistance(workers, lat, lng, viewerCity);
}

async function otherStateBuckets(query, viewerState, lat, lng) {
  const grouped = await WorkerProfile.aggregate([
    { $match: query },
    {
      $group: {
        _id: {
          $toLower: { $trim: { input: { $ifNull: ["$location.state", ""] } } },
        },
        n: { $sum: 1 },
      },
    },
  ]);

  const counts = new Map();
  for (const row of grouped) {
    const state = canonicalState(row._id);
    if (!state || state === viewerState) continue;
    counts.set(state, (counts.get(state) || 0) + row.n);
  }

  const unknown = await loadLightWorkers(withQuery(query, EMPTY_STATE));
  for (const worker of unknown) {
    const state = workerState(worker);
    if (!state || state === viewerState) continue;
    counts.set(state, (counts.get(state) || 0) + 1);
  }

  return [...counts.entries()]
    .map(([state, count]) => ({
      state,
      count,
      distance: stateDistanceKm(state, lat, lng),
    }))
    .sort((a, b) => a.distance - b.distance || a.state.localeCompare(b.state));
}

async function workersInOtherState(query, state, seed) {
  const [matched, unknown] = await Promise.all([
    state
      ? WorkerProfile.find(withQuery(query, { $or: stateMatchers(state) })).select("_id").lean()
      : [],
    state ? loadLightWorkers(withQuery(query, EMPTY_STATE)) : loadLightWorkers(withQuery(query, EMPTY_STATE)),
  ]);

  const ids = matched.map((worker) => String(worker._id));
  for (const worker of unknown) {
    if (workerState(worker) === state) ids.push(String(worker._id));
  }

  return [...new Set(ids)]
    .sort((a, b) => shuffleKey(a, seed) - shuffleKey(b, seed) || a.localeCompare(b))
    .map((id) => ({ id, distanceKm: null, sameState: false }));
}

/**
 * Same-state workers first, nearest first. After that, the closest other state,
 * then the next, each in a stable random order and without per-worker distance.
 * Only the workers needed for distance sorting inside the viewer's state are loaded.
 */
export async function browseWorkersByState({
  query,
  viewerState,
  viewerCity,
  lat,
  lng,
  seed,
  skip,
  limit,
}) {
  const sameState = await sameStateWorkers(query, viewerState, lat, lng, viewerCity);
  const buckets = await otherStateBuckets(query, viewerState, lat, lng);
  const otherTotal = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const total = sameState.length + otherTotal;
  const slice = [];

  if (skip < sameState.length) {
    slice.push(...sameState.slice(skip, skip + limit));
  }

  let otherSkip = Math.max(skip - sameState.length, 0);
  let remaining = limit - slice.length;
  for (const bucket of buckets) {
    if (remaining <= 0) break;
    if (otherSkip >= bucket.count) {
      otherSkip -= bucket.count;
      continue;
    }
    const ordered = await workersInOtherState(query, bucket.state, seed);
    const take = ordered.slice(otherSkip, otherSkip + remaining);
    slice.push(...take);
    remaining -= take.length;
    otherSkip = 0;
  }

  return { slice, total, sameStateTotal: sameState.length };
}

/** City or stateless browse: rank only the matching workers, then return one page. */
export async function browseWorkersByDistance({ query, lat, lng, skip, limit }) {
  const workers = await loadLightWorkers(query);
  const ranked = withDistance(workers, lat, lng);
  return {
    slice: ranked.slice(skip, skip + limit).map((worker) => ({ ...worker, sameState: true })),
    total: ranked.length,
    sameStateTotal: ranked.length,
  };
}
