import { QUICK_CITY_FALLBACKS } from '../data/presets';
import type {
  AlertLanguage,
  BroadcastAlert,
  Coordinates,
  EmergencyPlan,
  HazardLevel,
  InfrastructureAssessment,
  InfrastructureItem,
  RiskPolygon,
  VisionAnalysis,
  WeatherTelemetry,
} from '../types/flood';
import {
  buildEmergencyAlerts,
  classifyInfrastructureExposure,
  computeSeverityScore,
  distanceKm,
  estimateAffectedPopulation,
  extractJsonFromText,
  getHazardLevel,
} from '../utils/floodMath';

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 9000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function geocodeCity(query: string): Promise<{
  label: string;
  region: string;
  coordinates: Coordinates;
  source: 'live' | 'fallback';
}> {
  const clean = query.trim();
  if (!clean) throw new Error('Please enter a city or location name.');

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(clean)}`;
    const res = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/json' } },
      7000
    );
    if (res.ok) {
      const results = (await res.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;
      if (results.length > 0 && results[0].lat && results[0].lon) {
        const parts = (results[0].display_name || clean).split(',').map((s) => s.trim());
        const label = parts.slice(0, 2).join(', ') || clean;
        const region = parts.slice(1, 3).join(', ') || 'Selected Sector';
        return {
          label,
          region,
          coordinates: {
            lat: Number(Number(results[0].lat).toFixed(5)),
            lng: Number(Number(results[0].lon).toFixed(5)),
          },
          source: 'live',
        };
      }
    }
  } catch {
    // Fall back to local city directory below
  }

  const lower = clean.toLowerCase();
  const match = QUICK_CITY_FALLBACKS.find((entry) =>
    entry.keywords.some((kw) => lower.includes(kw)) || entry.label.toLowerCase().includes(lower)
  );
  if (match) {
    return {
      label: match.label,
      region: match.region,
      coordinates: { lat: match.lat, lng: match.lng },
      source: 'fallback',
    };
  }

  throw new Error(`Could not locate "${clean}". Try another city or click directly on the map.`);
}

export async function fetchOpenMeteoWeather(
  coords: Coordinates,
  presetHintId?: string
): Promise<WeatherTelemetry> {
  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}` +
    `&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m` +
    `&hourly=precipitation&past_days=2&forecast_days=2&timezone=auto`;

  const floodUrl =
    `https://flood-api.open-meteo.com/v1/flood?latitude=${coords.lat}&longitude=${coords.lng}` +
    `&daily=river_discharge,river_discharge_mean,river_discharge_max&past_days=3&forecast_days=4`;

  let weatherOk = false;
  let floodOk = false;

  let currentPrecipitationMm = 0;
  let humidityPct = 82;
  let windSpeedKmh = 18;
  let temperatureC = 27.5;
  let hourlyRain: Array<{ time: string; mm: number }> = [];
  let rain24hMm = 0;
  let rain72hMm = 0;

  let riverDischargeM3s = 0;
  let riverDischargeMeanM3s = 0;
  let riverDischargeMaxM3s = 0;
  let dailyDischarge: Array<{ date: string; m3s: number }> = [];

  try {
    const [wRes, fRes] = await Promise.allSettled([
      fetchWithTimeout(forecastUrl, {}, 8500),
      fetchWithTimeout(floodUrl, {}, 8500),
    ]);

    if (wRes.status === 'fulfilled' && wRes.value.ok) {
      const data = (await wRes.value.json()) as {
        current?: {
          temperature_2m?: number;
          relative_humidity_2m?: number;
          precipitation?: number;
          wind_speed_10m?: number;
        };
        hourly?: { time?: string[]; precipitation?: Array<number | null> };
      };
      if (data.current) {
        weatherOk = true;
        currentPrecipitationMm = Number(data.current.precipitation ?? 0);
        humidityPct = Number(data.current.relative_humidity_2m ?? 78);
        windSpeedKmh = Number(data.current.wind_speed_10m ?? 16);
        temperatureC = Number(data.current.temperature_2m ?? 28);
      }
      if (Array.isArray(data.hourly?.time) && Array.isArray(data.hourly?.precipitation)) {
        const times = data.hourly.time;
        const vals = data.hourly.precipitation.map((v) => (typeof v === 'number' ? v : 0));
        // Past 48h + next 24h
        const sliceStart = Math.max(0, vals.length - 48);
        hourlyRain = times.slice(sliceStart, sliceStart + 24).map((t, idx) => ({
          time: t.slice(11, 16),
          mm: Number((vals[sliceStart + idx] ?? 0).toFixed(1)),
        }));
        const recent24 = vals.slice(Math.max(0, vals.length - 48), Math.max(0, vals.length - 24));
        const recent72 = vals.slice(Math.max(0, vals.length - 72));
        rain24hMm = Number(recent24.reduce((a, b) => a + b, 0).toFixed(1));
        rain72hMm = Number(recent72.reduce((a, b) => a + b, 0).toFixed(1));
      }
    }

    if (fRes.status === 'fulfilled' && fRes.value.ok) {
      const fData = (await fRes.value.json()) as {
        daily?: {
          time?: string[];
          river_discharge?: Array<number | null>;
          river_discharge_mean?: Array<number | null>;
          river_discharge_max?: Array<number | null>;
        };
      };
      if (Array.isArray(fData.daily?.time) && Array.isArray(fData.daily?.river_discharge)) {
        const dischargeVals = fData.daily.river_discharge.map((v) => (typeof v === 'number' ? v : 0));
        const meanVals = (fData.daily.river_discharge_mean ?? []).map((v) => (typeof v === 'number' ? v : 0));
        const maxVals = (fData.daily.river_discharge_max ?? []).map((v) => (typeof v === 'number' ? v : 0));
        if (dischargeVals.some((v) => v > 0) || maxVals.some((v) => v > 0)) {
          floodOk = true;
        }
        const midIdx = Math.min(3, dischargeVals.length - 1);
        riverDischargeM3s = Number((dischargeVals[midIdx] ?? 0).toFixed(1));
        riverDischargeMeanM3s = Number((meanVals[midIdx] ?? Math.max(1, riverDischargeM3s * 0.6)).toFixed(1));
        riverDischargeMaxM3s = Number((maxVals[midIdx] ?? Math.max(riverDischargeM3s * 1.35, 1)).toFixed(1));
        dailyDischarge = fData.daily.time.map((date, idx) => ({
          date: date.slice(5),
          m3s: Number((dischargeVals[idx] ?? 0).toFixed(1)),
        }));
      }
    }
  } catch {
    // Fallback constructed cleanly below
  }

  // Build transparent fallback values when external Open-Meteo APIs are unreachable or rate-limited
  const presetBaselines: Record<
    string,
    { rain24: number; rain72: number; cur: number; discharge: number; mean: number; max: number; temp: number; hum: number; wind: number }
  > = {
    'gujarat-surat': { rain24: 142.5, rain72: 288.0, cur: 14.2, discharge: 1680, mean: 720, max: 2150, temp: 27.2, hum: 94, wind: 31 },
    'assam-guwahati': { rain24: 168.0, rain72: 342.4, cur: 18.6, discharge: 3420, mean: 1480, max: 4120, temp: 25.8, hum: 96, wind: 24 },
    'kerala-wayanad': { rain24: 194.2, rain72: 412.6, cur: 23.4, discharge: 690, mean: 240, max: 980, temp: 22.1, hum: 97, wind: 29 },
  };
  const fallback =
    (presetHintId && presetBaselines[presetHintId]) ||
    { rain24: 96.4, rain72: 184.2, cur: 9.8, discharge: 840, mean: 480, max: 1210, temp: 26.5, hum: 89, wind: 22 };

  if (!weatherOk) {
    currentPrecipitationMm = fallback.cur;
    rain24hMm = fallback.rain24;
    rain72hMm = fallback.rain72;
    humidityPct = fallback.hum;
    windSpeedKmh = fallback.wind;
    temperatureC = fallback.temp;
    hourlyRain = Array.from({ length: 24 }, (_, idx) => {
      const wave = Math.max(0.2, Math.sin((idx / 23) * Math.PI) * 1.4 + (idx % 4 === 0 ? 0.35 : -0.1));
      return {
        time: `${String(idx).padStart(2, '0')}:00`,
        mm: Number(((rain24hMm / 24) * wave).toFixed(1)),
      };
    });
  }

  if (!floodOk) {
    riverDischargeM3s = fallback.discharge;
    riverDischargeMeanM3s = fallback.mean;
    riverDischargeMaxM3s = fallback.max;
    const today = Date.now();
    dailyDischarge = [-3, -2, -1, 0, 1, 2, 3].map((offset) => {
      const d = new Date(today + offset * 86_400_000);
      const factor = offset === 0 ? 1 : offset < 0 ? 0.72 + offset * 0.08 : 1.05 - offset * 0.12;
      return {
        date: `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        m3s: Number(Math.max(10, riverDischargeM3s * factor).toFixed(0)),
      };
    });
  }

  const ratio = riverDischargeMeanM3s > 0 ? riverDischargeM3s / riverDischargeMeanM3s : 1;

  const isFullyLive = weatherOk && floodOk;
  const sourceNote = isFullyLive
    ? 'Live Open-Meteo Forecast + Flood Discharge API'
    : weatherOk
      ? 'Live rainfall · Simulated river discharge (flood API unavailable)'
      : floodOk
        ? 'Live river discharge · Estimated rainfall (weather API unavailable)'
        : 'Estimated monsoon telemetry (Open-Meteo unreachable)';

  return {
    source: weatherOk || floodOk ? 'live' : 'fallback',
    sourceNote,
    fetchedAt: new Date().toISOString(),
    currentPrecipitationMm,
    rain24hMm,
    rain72hMm,
    humidityPct,
    windSpeedKmh,
    temperatureC,
    riverDischargeM3s,
    riverDischargeMeanM3s,
    riverDischargeMaxM3s,
    dischargeRatio: Number(ratio.toFixed(2)),
    hourlyRain,
    dailyDischarge,
  };
}

function buildFallbackInfrastructure(
  center: Coordinates,
  cityLabel: string,
  polygons: RiskPolygon[]
): InfrastructureItem[] {
  const short = cityLabel.split(',')[0].trim() || 'Sector';
  const offsets: Array<{
    name: string;
    category: 'hospital' | 'shelter' | 'road';
    dLat: number;
    dLng: number;
    notes: string;
  }> = [
    { name: `${short} Civil General Hospital`, category: 'hospital', dLat: 0.009, dLng: -0.011, notes: '240 beds · Emergency ICU' },
    { name: `${short} Trauma & Maternity Care`, category: 'hospital', dLat: -0.013, dLng: 0.014, notes: '120 beds · Backup generator' },
    { name: `District Primary Health Center`, category: 'hospital', dLat: 0.022, dLng: 0.018, notes: '60 beds · High-ground annex' },
    { name: `Municipal Community Relief Hall`, category: 'shelter', dLat: 0.017, dLng: 0.008, notes: 'Capacity ~900 evacuees' },
    { name: `Government High School Camp`, category: 'shelter', dLat: -0.021, dLng: -0.016, notes: 'Capacity ~650 evacuees' },
    { name: `Higher Ground Stadium Shelter`, category: 'shelter', dLat: 0.031, dLng: -0.022, notes: 'Capacity ~1,800 evacuees' },
    { name: `${short} Ring Road Arterial`, category: 'road', dLat: 0.004, dLng: 0.006, notes: 'Low-lying underpass risk' },
    { name: `Riverfront Causeway & Bridge`, category: 'road', dLat: -0.007, dLng: -0.008, notes: 'Submergence prone' },
    { name: `NH Bypass Elevated Corridor`, category: 'road', dLat: 0.024, dLng: -0.009, notes: 'Primary evacuation route' },
  ];

  return offsets.map((o, idx) => {
    const lat = Number((center.lat + o.dLat).toFixed(5));
    const lng = Number((center.lng + o.dLng).toFixed(5));
    const dist = Number(distanceKm(center, { lat, lng }).toFixed(2));
    return {
      id: `fb-infra-${idx}`,
      name: o.name,
      category: o.category,
      lat,
      lng,
      distanceKm: dist,
      exposure: classifyInfrastructureExposure({ lat, lng }, polygons),
      notes: o.notes,
    };
  });
}

export async function fetchOverpassInfrastructure(
  center: Coordinates,
  cityLabel: string,
  polygons: RiskPolygon[],
  baselinePopDensityPerKm2: number,
  severityScore: number
): Promise<InfrastructureAssessment> {
  const radiusM = 5000;
  const overpassQuery = `
    [out:json][timeout:10];
    (
      node["amenity"="hospital"](around:${radiusM},${center.lat},${center.lng});
      way["amenity"="hospital"](around:${radiusM},${center.lat},${center.lng});
      node["amenity"="shelter"](around:${radiusM},${center.lat},${center.lng});
      node["social_facility"="shelter"](around:${radiusM},${center.lat},${center.lng});
      node["amenity"="school"](around:${radiusM},${center.lat},${center.lng});
      way["highway"~"primary|trunk|secondary"](around:${radiusM},${center.lat},${center.lng});
    );
    out center 45;
  `;

  let items: InfrastructureItem[] = [];
  let source: 'live' | 'fallback' = 'fallback';
  let sourceNote = 'Fallback sector inventory (Overpass API rate-limited or unreachable)';

  try {
    const res = await fetchWithTimeout(
      'https://overpass-api.de/api/interpreter',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
      },
      9500
    );
    if (res.ok) {
      const data = (await res.json()) as {
        elements?: Array<{
          id: number;
          type: string;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };
      const seenNames = new Set<string>();
      const collected: InfrastructureItem[] = [];

      for (const el of data.elements ?? []) {
        const lat = el.lat ?? el.center?.lat;
        const lng = el.lon ?? el.center?.lon;
        if (typeof lat !== 'number' || typeof lng !== 'number') continue;

        const tags = el.tags ?? {};
        const name = tags.name || tags['name:en'] || '';
        if (!name || seenNames.has(name)) continue;

        let category: InfrastructureItem['category'] | null = null;
        if (tags.amenity === 'hospital') category = 'hospital';
        else if (
          tags.amenity === 'shelter' ||
          tags.social_facility === 'shelter' ||
          tags.amenity === 'school'
        ) {
          category = 'shelter';
        } else if (tags.highway) {
          category = 'road';
        }
        if (!category) continue;

        // Limit per category for crisp UI & map readability
        const countForCat = collected.filter((c) => c.category === category).length;
        if (countForCat >= 6) continue;

        seenNames.add(name);
        collected.push({
          id: `osm-${el.type}-${el.id}`,
          name: name.slice(0, 64),
          category,
          lat: Number(lat.toFixed(5)),
          lng: Number(lng.toFixed(5)),
          distanceKm: Number(distanceKm(center, { lat, lng }).toFixed(2)),
          exposure: classifyInfrastructureExposure({ lat, lng }, polygons),
          notes:
            category === 'road'
              ? tags.highway
                ? `${tags.highway.toUpperCase()} corridor`
                : 'Major corridor'
              : tags.amenity === 'school'
                ? 'Designated school shelter candidate'
                : undefined,
        });
      }

      if (collected.length >= 3) {
        items = collected.sort((a, b) => a.distanceKm - b.distanceKm);
        source = 'live';
        sourceNote = `Live OpenStreetMap Overpass query (${items.length} facilities within 5 km)`;
      }
    }
  } catch {
    // Fallback below
  }

  if (items.length === 0) {
    items = buildFallbackInfrastructure(center, cityLabel, polygons);
  }

  const atRisk = (item: InfrastructureItem) =>
    item.exposure === 'Inside Severe Zone' || item.exposure === 'High Risk Zone';

  const atRiskHospitals = items.filter((i) => i.category === 'hospital' && atRisk(i)).length;
  const atRiskShelters = items.filter((i) => i.category === 'shelter' && atRisk(i)).length;
  const atRiskRoads = items.filter((i) => i.category === 'road' && atRisk(i)).length;
  const estimatedAreaKm2 = polygons.find((p) => p.level === 'moderate')?.areaKm2 ?? 28;
  const estimatedAffectedPop = estimateAffectedPopulation(
    polygons,
    baselinePopDensityPerKm2,
    severityScore
  );

  return {
    source,
    sourceNote,
    fetchedAt: new Date().toISOString(),
    items,
    atRiskHospitals,
    atRiskShelters,
    atRiskRoads,
    estimatedAffectedPop,
    estimatedAreaKm2,
  };
}

export async function imageSourceToBase64(imageUrl: string): Promise<{ mimeType: string; data: string } | null> {
  try {
    if (imageUrl.startsWith('data:')) {
      const match = imageUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (match) return { mimeType: match[1], data: match[2] };
      return null;
    }
    const res = await fetchWithTimeout(imageUrl, {}, 8000);
    if (!res.ok) return null;
    const blob = await res.blob();
    const mimeType = blob.type || 'image/jpeg';
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const base64 = result.split(',')[1] || '';
        resolve(base64 ? { mimeType, data: base64 } : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function analyzeFloodImageWithGemini(params: {
  imageUrl: string;
  imageLabel: string;
  location: string;
  presetId?: string;
}): Promise<VisionAnalysis> {
  const encoded = await imageSourceToBase64(params.imageUrl);

  if (encoded) {
    try {
      const prompt = [
        `You are a Multimodal Disaster Vision Analyst inspecting a ground-level or drone flood photo for ${params.location}.`,
        `Return ONLY a valid JSON object with these exact keys:`,
        `{`,
        `  "estimatedDepthMinCm": number,`,
        `  "estimatedDepthMaxCm": number,`,
        `  "hazardLevel": "Low" | "Moderate" | "High" | "Severe" | "Critical",`,
        `  "confidencePct": number,`,
        `  "submergedRoads": boolean,`,
        `  "submergedVehicles": boolean,`,
        `  "debrisOrLandslide": boolean,`,
        `  "detectedFeatures": string[],`,
        `  "summary": string`,
        `}`,
        `Estimate water depth using visible cues (curbs, vehicle tires/hoods, doorway steps, trees, embankments). Keep summary concise (2 sentences max).`,
      ].join('\n');

      const res = await fetchWithTimeout(
        '/api/gemini',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: encoded.mimeType,
                      data: encoded.data,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
            },
          }),
        },
        18000
      );

      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        const parsed = extractJsonFromText<{
          estimatedDepthMinCm?: number;
          estimatedDepthMaxCm?: number;
          hazardLevel?: HazardLevel;
          confidencePct?: number;
          submergedRoads?: boolean;
          submergedVehicles?: boolean;
          debrisOrLandslide?: boolean;
          detectedFeatures?: string[];
          summary?: string;
        }>(rawText);

        if (parsed && typeof parsed.summary === 'string') {
          const minCm = Math.max(5, Math.round(Number(parsed.estimatedDepthMinCm) || 35));
          const maxCm = Math.max(minCm + 10, Math.round(Number(parsed.estimatedDepthMaxCm) || 85));
          const allowedLevels: HazardLevel[] = ['Low', 'Moderate', 'High', 'Severe', 'Critical'];
          const hazardLevel: HazardLevel = allowedLevels.includes(parsed.hazardLevel as HazardLevel)
            ? (parsed.hazardLevel as HazardLevel)
            : maxCm >= 120
              ? 'Critical'
              : maxCm >= 75
                ? 'Severe'
                : 'High';

          return {
            source: 'live-gemini',
            sourceNote: 'Live multimodal Gemini vision analysis via /api/gemini',
            analyzedAt: new Date().toISOString(),
            imageLabel: params.imageLabel,
            estimatedDepthCm: { min: minCm, max: maxCm },
            estimatedDepthLabel: `${(minCm / 100).toFixed(2)} – ${(maxCm / 100).toFixed(2)} m (${minCm}–${maxCm} cm)`,
            hazardLevel,
            confidencePct: Math.min(98, Math.max(55, Math.round(Number(parsed.confidencePct) || 86))),
            submergedRoads: Boolean(parsed.submergedRoads),
            submergedVehicles: Boolean(parsed.submergedVehicles),
            debrisOrLandslide: Boolean(parsed.debrisOrLandslide),
            detectedFeatures: Array.isArray(parsed.detectedFeatures)
              ? parsed.detectedFeatures.slice(0, 5).map(String)
              : ['Standing surface floodwater', 'Submerged road corridor'],
            summary: parsed.summary,
          };
        }
      }
    } catch {
      // Transparently fall back to clearly labeled estimate below
    }
  }

  // Clearly labeled fallback estimate when /api/gemini is unavailable or rate-limited
  const fallbackByPreset: Record<string, Omit<VisionAnalysis, 'analyzedAt' | 'imageLabel' | 'source' | 'sourceNote'>> = {
    'gujarat-surat': {
      estimatedDepthCm: { min: 65, max: 115 },
      estimatedDepthLabel: '0.65 – 1.15 m (65–115 cm)',
      hazardLevel: 'Severe',
      confidencePct: 84,
      submergedRoads: true,
      submergedVehicles: true,
      debrisOrLandslide: false,
      detectedFeatures: [
        'Arterial avenues fully submerged',
        'Sedans & auto-rickshaws inundated to wheel/door line',
        'Ground-floor commercial entrances surrounded by turbid water',
      ],
      summary:
        'Turbid urban floodwater covers primary intersections up to vehicle door level (~0.65–1.15 m). Vehicular evacuation is unsafe along submerged avenues; deploy high-clearance trucks and inflatable boats.',
    },
    'assam-guwahati': {
      estimatedDepthCm: { min: 95, max: 185 },
      estimatedDepthLabel: '0.95 – 1.85 m (95–185 cm)',
      hazardLevel: 'Critical',
      confidencePct: 86,
      submergedRoads: true,
      submergedVehicles: false,
      debrisOrLandslide: false,
      detectedFeatures: [
        'Embankment breach across low-lying farmland',
        'Isolated village clusters surrounded by silt-laden water',
        'Country boats active along breached road corridor',
      ],
      summary:
        'Expansive river overflow spans adjacent agricultural basins and breaches a raised road segment. Settlements appear cut off from road access, requiring sustained boat-based relief and dry-ration air/water drops.',
    },
    'kerala-wayanad': {
      estimatedDepthCm: { min: 45, max: 110 },
      estimatedDepthLabel: '0.45 – 1.10 m (45–110 cm)',
      hazardLevel: 'Severe',
      confidencePct: 82,
      submergedRoads: true,
      submergedVehicles: true,
      debrisOrLandslide: true,
      detectedFeatures: [
        'High-velocity muddy flash runoff across ghat highway',
        'Red-soil hillside debris and uprooted trees blocking lanes',
        'Stranded passenger transit bus adjacent to slope toe',
      ],
      summary:
        'Fast-moving sediment runoff and slope-failure debris actively obstruct the mountain highway. High secondary landslide risk remains on saturated embankments; halt hillside traffic immediately.',
    },
  };

  const fallback =
    (params.presetId && fallbackByPreset[params.presetId]) || {
      estimatedDepthCm: { min: 45, max: 95 },
      estimatedDepthLabel: '0.45 – 0.95 m (45–95 cm)',
      hazardLevel: 'High' as HazardLevel,
      confidencePct: 74,
      submergedRoads: true,
      submergedVehicles: false,
      debrisOrLandslide: false,
      detectedFeatures: ['Surface water accumulation on roadway', 'Elevated floodwater turbidity'],
      summary:
        'Estimated field assessment indicates hazardous standing water across low-lying road corridors. Verify depth markers manually before routing rescue vehicles.',
    };

  return {
    source: 'estimated-fallback',
    sourceNote: 'Estimated fallback (live /api/gemini unavailable or key not configured)',
    analyzedAt: new Date().toISOString(),
    imageLabel: params.imageLabel,
    ...fallback,
  };
}

export async function generateEmergencyPlanWithGemini(params: {
  location: string;
  region: string;
  weather: WeatherTelemetry;
  vision: VisionAnalysis;
  infra: InfrastructureAssessment;
  coordinates: Coordinates;
}): Promise<EmergencyPlan> {
  const baseSeverity = computeSeverityScore({
    rain24hMm: params.weather.rain24hMm,
    rain72hMm: params.weather.rain72hMm,
    dischargeRatio: params.weather.dischargeRatio,
    visionDepthMaxCm: params.vision.estimatedDepthCm.max,
    debrisOrLandslide: params.vision.debrisOrLandslide,
    atRiskHospitals: params.infra.atRiskHospitals,
  });

  const safeShelter =
    params.infra.items.find((i) => i.category === 'shelter' && i.exposure !== 'Inside Severe Zone')
      ?.name ?? 'nearest elevated municipal shelter';

  const evacuationDirection =
    params.coordinates.lat > 24 ? 'North-East higher ground corridor' : 'North-West elevated bypass corridor';

  const fallbackAlerts = buildEmergencyAlerts({
    location: params.location,
    severityScore: baseSeverity,
    hazardLevel: getHazardLevel(baseSeverity),
    rain24hMm: params.weather.rain24hMm,
    evacuationDirection,
    shelterName: safeShelter,
  });

  const atRiskHospitalsList = params.infra.items
    .filter((i) => i.category === 'hospital' && i.exposure !== 'Clear Buffer')
    .slice(0, 3)
    .map((h) => `${h.name} (${h.exposure})`)
    .join(', ');

  try {
    const prompt = [
      `You are an Emergency Response Coordinator generating a structured action plan for ${params.location} (${params.region}).`,
      `Telemetry: 24h rain ${params.weather.rain24hMm}mm, river discharge ${params.weather.riverDischargeM3s} m3/s (${params.weather.dischargeRatio}x mean).`,
      `Vision: depth ${params.vision.estimatedDepthLabel}, hazard ${params.vision.hazardLevel}, debris/landslide=${params.vision.debrisOrLandslide}.`,
      `Infrastructure: ${params.infra.atRiskHospitals} hospitals at risk (${atRiskHospitalsList || 'none listed'}), ${params.infra.atRiskRoads} roads exposed, est. affected pop ${params.infra.estimatedAffectedPop}.`,
      `Return ONLY valid JSON with keys:`,
      `{`,
      `  "severityScore": number (1-10),`,
      `  "evacuationDirections": string[] (3 concise steps),`,
      `  "priorityActions": [{ "order": number, "title": string, "detail": string, "timeframe": string, "unit": string }] (4 items),`,
      `  "alerts": { "en": string, "hi": string, "gu": string }`,
      `}`,
      `Ensure Hindi ("hi") uses Devanagari script and Gujarati ("gu") uses Gujarati script.`,
    ].join('\n');

    const res = await fetchWithTimeout(
      '/api/gemini',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      },
      18000
    );

    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const parsed = extractJsonFromText<{
        severityScore?: number;
        evacuationDirections?: string[];
        priorityActions?: EmergencyPlan['priorityActions'];
        alerts?: Partial<Record<AlertLanguage, string>>;
      }>(rawText);

      if (parsed && Array.isArray(parsed.priorityActions) && parsed.priorityActions.length > 0) {
        const finalScore = Math.max(
          1,
          Math.min(10, Math.round((Number(parsed.severityScore) || baseSeverity) * 10) / 10)
        );
        return {
          source: 'live-gemini',
          sourceNote: 'Live Gemini emergency coordination plan via /api/gemini',
          generatedAt: new Date().toISOString(),
          severityScore: finalScore,
          severityLabel: getHazardLevel(finalScore),
          evacuationDirections:
            Array.isArray(parsed.evacuationDirections) && parsed.evacuationDirections.length > 0
              ? parsed.evacuationDirections.slice(0, 4).map(String)
              : [
                  `Route civilians away from riverfront lowlands toward ${evacuationDirection}.`,
                  `Stage assembly points at ${safeShelter} above predicted crest height.`,
                  'Restrict light vehicles on submerged underpasses; allow rescue rigs only.',
                ],
          priorityActions: parsed.priorityActions.slice(0, 4).map((a, idx) => ({
            order: idx + 1,
            title: String(a.title || `Action ${idx + 1}`),
            detail: String(a.detail || ''),
            timeframe: String(a.timeframe || 'T+0 to 2h'),
            unit: String(a.unit || 'NDRF / SDRF'),
          })),
          alerts: {
            en: parsed.alerts?.en?.trim() || fallbackAlerts.en,
            hi: parsed.alerts?.hi?.trim() || fallbackAlerts.hi,
            gu: parsed.alerts?.gu?.trim() || fallbackAlerts.gu,
          },
        };
      }
    }
  } catch {
    // Transparent fallback below
  }

  const severityLabel = getHazardLevel(baseSeverity);

  return {
    source: 'estimated-fallback',
    sourceNote: 'Deterministic emergency plan fallback (live /api/gemini unavailable)',
    generatedAt: new Date().toISOString(),
    severityScore: baseSeverity,
    severityLabel,
    evacuationDirections: [
      `Prioritize vertical evacuation or movement toward ${evacuationDirection}.`,
      `Direct displaced residents to ${safeShelter} (${params.infra.atRiskShelters} lower shelters require monitoring).`,
      params.vision.debrisOrLandslide
        ? 'Close hillside ghat roads immediately due to active debris and secondary slide risk.'
        : 'Block low-lying arterial underpasses and reroute ambulances via elevated bypass corridors.',
    ],
    priorityActions: [
      {
        order: 1,
        title: 'Deploy swift-water rescue teams & boats',
        detail: `Pre-position inflatable rescue boats and high-clearance vehicles inside the severe inundation core impacting ~${params.infra.estimatedAffectedPop.toLocaleString()} residents.`,
        timeframe: 'T+0 – 30 min',
        unit: 'NDRF / SDRF',
      },
      {
        order: 2,
        title: 'Protect hospital power & patient transfer',
        detail:
          params.infra.atRiskHospitals > 0
            ? `Verify diesel generator reserves and establish boat/ambulance access corridors for ${params.infra.atRiskHospitals} hospital(s) inside high-risk flood zones.`
            : 'Confirm buffer hospitals remain operational and reserve ICU/trauma surge capacity for incoming evacuees.',
        timeframe: 'T+30 – 90 min',
        unit: 'Health Dept',
      },
      {
        order: 3,
        title: 'Enforce road closures & shelter intake',
        detail: `Barricade ${params.infra.atRiskRoads} exposed road segment(s) and activate clean water, triage, and dry rations at ${safeShelter}.`,
        timeframe: 'T+1 – 3 hrs',
        unit: 'Traffic & Relief',
      },
      {
        order: 4,
        title: 'Broadcast multilingual public advisory',
        detail: `Approve and dispatch the ${severityLabel} (${baseSeverity.toFixed(1)}/10) warning in English, Hindi, and Gujarati after supervisor sign-off.`,
        timeframe: 'Immediate',
        unit: 'Command HITL',
      },
    ],
    alerts: fallbackAlerts,
  };
}

export async function dispatchTelegramAlert(payload: {
  location: string;
  severity: number;
  message: string;
  language: AlertLanguage;
  incidentId: string;
  coordinates: Coordinates;
}): Promise<{
  ok: boolean;
  mode: 'telegram-live' | 'preview-broadcast';
  messageId: string;
  note: string;
  alert: BroadcastAlert;
}> {
  try {
    const res = await fetchWithTimeout(
      '/api/telegram',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      9000
    );
    if (res.ok) {
      return (await res.json()) as {
        ok: boolean;
        mode: 'telegram-live' | 'preview-broadcast';
        messageId: string;
        note: string;
        alert: BroadcastAlert;
      };
    }
  } catch {
    // Graceful local simulation if running purely statically (e.g. Cloudflare Pages without Functions)
  }

  const simulatedAlert: BroadcastAlert = {
    id: `alert-local-${Date.now()}`,
    incidentId: payload.incidentId,
    location: payload.location,
    severity: payload.severity,
    language: payload.language,
    message: payload.message,
    dispatchedAt: new Date().toISOString(),
    mode: 'preview-broadcast',
    messageId: `local-${String(Date.now()).slice(-6)}`,
    coordinates: payload.coordinates,
  };

  return {
    ok: true,
    mode: 'preview-broadcast',
    messageId: simulatedAlert.messageId,
    note: 'Alert recorded in local preview mode (/api/telegram unreachable).',
    alert: simulatedAlert,
  };
}
