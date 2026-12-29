const PLACES_URL = "https://places.googleapis.com/v1";
const REQUEST_TIMEOUT_MS = 8000;
const BIAS_RADIUS_METERS = 50000;

const safeToken = (value) =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined;

async function callPlaces(path, { body, fieldMask } = {}) {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) throw Object.assign(new Error("GOOGLE_PLACES_API_KEY is not configured"), { status: 503 });

  const response = await fetch(`${PLACES_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      ...(fieldMask ? { "X-Goog-FieldMask": fieldMask } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(data.error?.message || `Google Places error ${response.status}`), {
      status: response.status === 400 || response.status === 404 ? response.status : 502,
    });
  }
  return data;
}

function handleError(res, error) {
  console.error("Google Places error:", error.message);
  res.status(error.status || 502).json({ message: "Unable to fetch places right now" });
}

const MAX_SUGGESTIONS = 6;

function cleanDisplay(text) {
  const parts = (text || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts
    .filter((part, i) => parts.findIndex((p) => p.toLowerCase() === part.toLowerCase()) === i)
    .join(", ");
}

const isAreaType = (types = []) =>
  types.some((t) => t === "geocode" || t === "political" || t === "route" || t === "neighborhood");

function toSuggestions(data) {
  return mergeSuggestions(
    (data.suggestions || []).map(({ placePrediction: prediction }) => {
      const display = cleanDisplay(prediction?.text?.text);
      if (!prediction?.placeId || !display) return null;
      return {
        id: prediction.placeId,
        label: prediction.structuredFormat?.mainText?.text || display.split(",")[0].trim(),
        display,
        isArea: isAreaType(prediction.types),
        distance: prediction.distanceMeters,
      };
    }).filter(Boolean)
  );
}

function mergeSuggestions(...lists) {
  const ids = new Set();
  const names = new Set();
  const items = [];
  for (const item of lists.flat()) {
    const name = item.display.toLowerCase().replace(/\brd\b/g, "road");
    if (ids.has(item.id) || names.has(name)) continue;
    ids.add(item.id);
    names.add(name);
    items.push(item);
  }
  return items;
}

const areasFirst = (items) => [
  ...items.filter((item) => item.isArea),
  ...items.filter((item) => !item.isArea),
];

function isNearby(item, city) {
  if (Number.isFinite(item.distance)) return item.distance <= BIAS_RADIUS_METERS;
  return Boolean(city) && item.display.toLowerCase().split(", ").includes(city.toLowerCase());
}

async function searchTextAreas(textQuery, locationBias) {
  const data = await callPlaces("/places:searchText", {
    body: {
      textQuery,
      languageCode: "en",
      regionCode: "in",
      pageSize: 10,
      ...(locationBias ? { locationBias } : {}),
    },
    fieldMask: "places.id,places.formattedAddress,places.types,places.addressComponents",
  });
  const items = [];
  for (const place of data.places || []) {
    if (!place.id || !isAreaType(place.types)) continue;
    const inIndia = place.addressComponents?.some(
      (c) => c.types?.includes("country") && c.shortText === "IN"
    );
    if (!inIndia) continue;
    const display = cleanDisplay((place.formattedAddress || "").replace(/\s*\b\d{6}\b/, ""));
    if (!display) continue;
    items.push({ id: place.id, label: display.split(",")[0].trim(), display, isArea: true });
  }
  return mergeSuggestions(items);
}

export async function autocompletePlaces(req, res) {
  const input = String(req.query.q || "").trim().slice(0, 120);
  if (input.length < 2) return res.json([]);

  const city = String(req.query.city || "").trim().slice(0, 60);
  const lat = Number.parseFloat(req.query.lat);
  const lng = Number.parseFloat(req.query.lng);
  const hasCenter = Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const center = { latitude: lat, longitude: lng };
  const locationBias = hasCenter
    ? { circle: { center, radius: BIAS_RADIUS_METERS } }
    : undefined;

  const body = {
    input,
    includedRegionCodes: ["in"],
    languageCode: "en",
    regionCode: "in",
    sessionToken: safeToken(req.query.sessionToken),
    ...(hasCenter ? { origin: center, locationBias } : {}),
  };
  const autocomplete = async (extra = {}) =>
    toSuggestions(await callPlaces("/places:autocomplete", { body: { ...body, ...extra } }));

  try {
    let suggestions = await autocomplete({ includedPrimaryTypes: ["(regions)"] });
    const hasRegions = suggestions.length > 0;
    const hasNearby = () => suggestions.some((item) => isNearby(item, city));

    // Small localities are often only recognised when the city name is included.
    if (
      city &&
      input.length >= 3 &&
      !input.toLowerCase().includes(city.toLowerCase()) &&
      !hasNearby()
    ) {
      const local = areasFirst(await autocomplete({ input: `${input} ${city}` })).filter(
        (item) =>
          isNearby(item, city) &&
          !item.label.toLowerCase().includes(city.toLowerCase()) &&
          item.label.toLowerCase() !== city.toLowerCase()
      );
      const localAreas = local.filter((item) => item.isArea);
      suggestions = mergeSuggestions(localAreas.length ? localAreas : local.slice(0, 2), suggestions);
    }

    if (!hasRegions || (hasCenter && !city && !hasNearby())) {
      const broader = areasFirst(await autocomplete());
      const areas = broader.filter((item) => item.isArea);
      suggestions = mergeSuggestions(
        suggestions,
        suggestions.length ? areas : broader
      );
    }

    if (suggestions.length === 0 && input.length >= 4) {
      suggestions = await searchTextAreas(input, locationBias);
    }

    res.json(
      suggestions
        .slice(0, MAX_SUGGESTIONS)
        .map(({ id, label, display }) => ({ id, label, display }))
    );
  } catch (error) {
    handleError(res, error);
  }
}

const GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";
const AREA_TYPES = ["sublocality_level_3", "sublocality_level_2", "sublocality_level_1"];

function distanceMeters(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const x = (lng2 - lng1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  const y = (lat2 - lat1) * rad;
  return Math.hypot(x, y) * 6371000;
}

const componentOf = (result, type) =>
  result?.address_components?.find((c) => c.types?.includes(type))?.long_name?.trim() || "";

function mostCommon(values) {
  const counts = new Map();
  for (const value of values) {
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

const isUsableRoad = (road) => road && !/^unnamed/i.test(road);

export async function reverseGeocode(req, res) {
  const lat = Number.parseFloat(req.query.lat);
  const lng = Number.parseFloat(req.query.lng);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
    return res.status(400).json({ message: "Invalid coordinates" });
  }

  try {
    const apiKey = process.env.GOOGLE_PLACES_API_KEY;
    if (!apiKey) throw Object.assign(new Error("GOOGLE_PLACES_API_KEY is not configured"), { status: 503 });

    const params = new URLSearchParams({ latlng: `${lat},${lng}`, language: "en", key: apiKey });
    const response = await fetch(`${GEOCODE_URL}?${params}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await response.json().catch(() => ({}));
    if (data.status === "ZERO_RESULTS") {
      return res.status(404).json({ message: "No address found for this location" });
    }
    if (data.status !== "OK" || !data.results?.length) {
      throw new Error(data.error_message || `Google Geocoding error ${data.status || response.status}`);
    }

    const results = data.results;
    const byType = (type) => results.find((r) => r.types?.includes(type));
    const nearby = results.filter((r) => {
      const point = r.geometry?.location;
      return point && distanceMeters(lat, lng, point.lat, point.lng) <= 150;
    });
    const candidates = nearby.length ? nearby : results.slice(0, 3);

    const country = mostCommon(results.map((r) => componentOf(r, "country")));
    const state = mostCommon(results.map((r) => componentOf(r, "administrative_area_level_1")));
    const pincode =
      mostCommon(candidates.map((r) => componentOf(r, "postal_code"))) ||
      mostCommon(results.map((r) => componentOf(r, "postal_code")));

    const areaSource = AREA_TYPES.map(byType).find(Boolean);
    const areas = AREA_TYPES.map(
      (type) =>
        componentOf(areaSource, type) ||
        componentOf(byType(type), type) ||
        mostCommon(candidates.map((r) => componentOf(r, type)))
    );
    const sublocality =
      areas.find(Boolean) ? "" : mostCommon(candidates.map((r) => componentOf(r, "sublocality")));
    // Neighborhood tags are often inconsistent, so only use them when no sublocality is known.
    const neighborhood = areas.some(Boolean)
      ? ""
      : componentOf(byType("neighborhood"), "neighborhood") ||
        mostCommon(candidates.map((r) => componentOf(r, "neighborhood")));

    const routeResult = candidates.find((r) => r.types?.includes("route"));
    const road = [routeResult, ...candidates]
      .map((r) => componentOf(r, "route"))
      .find(isUsableRoad) || "";

    const plusCode = byType("plus_code");
    const district =
      componentOf(byType("administrative_area_level_3"), "administrative_area_level_3") ||
      mostCommon(results.map((r) => componentOf(r, "administrative_area_level_3"))) ||
      mostCommon(results.map((r) => componentOf(r, "administrative_area_level_2")));
    const city =
      componentOf(plusCode, "locality") ||
      mostCommon([...candidates, byType("locality")].map((r) => componentOf(r, "locality"))) ||
      componentOf(byType("locality"), "locality") ||
      mostCommon(results.map((r) => componentOf(r, "administrative_area_level_4"))) ||
      [...areas].reverse().find(Boolean) ||
      district;

    const seen = new Set([city.toLowerCase()]);
    const parts = [road, neighborhood, sublocality, ...areas].filter((part) => {
      const key = part.toLowerCase();
      if (!part || seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    res.json({
      address: (parts.length > 3 ? [...parts.slice(0, 2), parts[parts.length - 1]] : parts).join(", ") ||
        city,
      city,
      state,
      district,
      country,
      pincode,
    });
  } catch (error) {
    handleError(res, error);
  }
}

export async function getPlaceDetails(req, res) {
  const placeId = String(req.params.placeId || "");
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(placeId)) {
    return res.status(400).json({ message: "Invalid place id" });
  }

  const params = new URLSearchParams({ languageCode: "en", regionCode: "in" });
  const sessionToken = safeToken(req.query.sessionToken);
  if (sessionToken) params.set("sessionToken", sessionToken);

  try {
    const place = await callPlaces(`/places/${placeId}?${params}`, {
      fieldMask: "id,formattedAddress,addressComponents,location",
    });
    const components = place.addressComponents || [];
    const find = (...types) => {
      for (const type of types) {
        const match = components.find((component) => component.types?.includes(type));
        if (match?.longText) return match.longText;
      }
      return "";
    };

    const display = place.formattedAddress || "";
    const state = find("administrative_area_level_1");
    const city =
      find(
        "locality",
        "sublocality_level_1",
        "sublocality",
        "neighborhood",
        "administrative_area_level_4",
        "administrative_area_level_3",
        "administrative_area_level_2"
      ) ||
      display.split(",")[0]?.trim() ||
      state;

    const { longitude, latitude } = place.location || {};
    res.json({
      id: place.id || placeId,
      display,
      city,
      state,
      coordinates:
        Number.isFinite(longitude) && Number.isFinite(latitude) ? [longitude, latitude] : undefined,
    });
  } catch (error) {
    handleError(res, error);
  }
}
