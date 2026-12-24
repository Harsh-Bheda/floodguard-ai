import type {
  AlertLanguage,
  Coordinates,
  HazardLevel,
  InfrastructureItem,
  RiskPolygon,
} from '../types/flood';

export function distanceKm(a: Coordinates, b: Coordinates): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function getHazardLevel(score: number): HazardLevel {
  if (score >= 9) return 'Critical';
  if (score >= 7) return 'Severe';
  if (score >= 5) return 'High';
  if (score >= 3) return 'Moderate';
  return 'Low';
}

export interface SeverityInputs {
  rain24hMm: number;
  rain72hMm: number;
  dischargeRatio: number;
  visionDepthMaxCm?: number;
  debrisOrLandslide?: boolean;
  atRiskHospitals?: number;
}

export function computeSeverityScore(inputs: SeverityInputs): number {
  let score = 1.5;

  // Rainfall intensity contribution (up to 3.2 pts)
  const rainFactor = Math.min(3.2, inputs.rain24hMm / 48 + inputs.rain72hMm / 240);
  score += rainFactor;

  // River discharge anomaly contribution (up to 2.8 pts)
  const ratio = Math.max(0.2, inputs.dischargeRatio);
  if (ratio >= 2.2) score += 2.8;
  else if (ratio >= 1.6) score += 2.1;
  else if (ratio >= 1.2) score += 1.4;
  else if (ratio >= 0.9) score += 0.8;
  else score += 0.3;

  // Ground/drone vision depth contribution (up to 1.8 pts)
  if (typeof inputs.visionDepthMaxCm === 'number' && inputs.visionDepthMaxCm > 0) {
    score += Math.min(1.8, inputs.visionDepthMaxCm / 85);
  }

  // Landslide / debris multiplier
  if (inputs.debrisOrLandslide) score += 0.7;

  // Exposed critical hospital penalty
  if (inputs.atRiskHospitals && inputs.atRiskHospitals > 0) {
    score += Math.min(0.6, inputs.atRiskHospitals * 0.25);
  }

  const clamped = Math.max(1, Math.min(10, score));
  return Math.round(clamped * 10) / 10;
}

function buildOrganicRing(
  center: Coordinates,
  radiusKm: number,
  seedOffset: number,
  vertices = 16,
  elongationX = 1.18,
  elongationY = 0.88
): Array<[number, number]> {
  const latDegPerKm = 1 / 110.574;
  const lngDegPerKm = 1 / (111.32 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));

  const points: Array<[number, number]> = [];
  for (let i = 0; i < vertices; i++) {
    const angle = (i / vertices) * Math.PI * 2;
    const harmonic =
      1 +
      0.16 * Math.sin(angle * 2 + seedOffset) +
      0.1 * Math.cos(angle * 3 - seedOffset * 0.7) +
      0.06 * Math.sin(angle * 5 + seedOffset * 1.4);
    const r = radiusKm * harmonic;
    const dLat = Math.sin(angle) * r * elongationY * latDegPerKm;
    const dLng = Math.cos(angle) * r * elongationX * lngDegPerKm;
    points.push([Number((center.lat + dLat).toFixed(5)), Number((center.lng + dLng).toFixed(5))]);
  }
  return points;
}

export function generateFloodRiskPolygons(
  center: Coordinates,
  rain24hMm: number,
  dischargeRatio: number
): RiskPolygon[] {
  const severityMultiplier = Math.max(
    0.55,
    Math.min(1.65, 0.5 + rain24hMm / 190 + Math.max(0, dischargeRatio - 0.8) * 0.32)
  );
  const seed = Math.abs(Math.sin(center.lat * 12.9898 + center.lng * 78.233)) * 6.28;

  const severeRadius = 1.15 * severityMultiplier;
  const highRadius = 2.35 * severityMultiplier;
  const moderateRadius = 3.8 * severityMultiplier;

  return [
    {
      id: 'zone-moderate',
      level: 'moderate',
      label: 'Moderate Watch Zone',
      estimatedDepthM: '0.1 – 0.4 m',
      areaKm2: Number((Math.PI * moderateRadius * moderateRadius).toFixed(1)),
      coordinates: buildOrganicRing(center, moderateRadius, seed + 0.3, 18, 1.24, 0.9),
    },
    {
      id: 'zone-high',
      level: 'high',
      label: 'High Risk Flood Zone',
      estimatedDepthM: '0.4 – 1.1 m',
      areaKm2: Number((Math.PI * highRadius * highRadius).toFixed(1)),
      coordinates: buildOrganicRing(center, highRadius, seed + 1.1, 16, 1.16, 0.86),
    },
    {
      id: 'zone-severe',
      level: 'severe',
      label: 'Severe Inundation Core',
      estimatedDepthM: '1.1 – 2.4+ m',
      areaKm2: Number((Math.PI * severeRadius * severeRadius).toFixed(1)),
      coordinates: buildOrganicRing(center, severeRadius, seed + 2.0, 14, 1.12, 0.82),
    },
  ];
}

export function pointInPolygon(point: Coordinates, polygon: Array<[number, number]>): boolean {
  let inside = false;
  const x = point.lng;
  const y = point.lat;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const yi = polygon[i][0];
    const xi = polygon[i][1];
    const yj = polygon[j][0];
    const xj = polygon[j][1];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function classifyInfrastructureExposure(
  itemCoords: Coordinates,
  polygons: RiskPolygon[]
): InfrastructureItem['exposure'] {
  const severe = polygons.find((p) => p.level === 'severe');
  const high = polygons.find((p) => p.level === 'high');
  const moderate = polygons.find((p) => p.level === 'moderate');
  if (severe && pointInPolygon(itemCoords, severe.coordinates)) return 'Inside Severe Zone';
  if (high && pointInPolygon(itemCoords, high.coordinates)) return 'High Risk Zone';
  if (moderate && pointInPolygon(itemCoords, moderate.coordinates)) return 'Moderate Watch';
  return 'Clear Buffer';
}

export function estimateAffectedPopulation(
  polygons: RiskPolygon[],
  baselineDensityPerKm2: number,
  severityScore: number
): number {
  const severeArea = polygons.find((p) => p.level === 'severe')?.areaKm2 ?? 2.5;
  const highArea = Math.max(0, (polygons.find((p) => p.level === 'high')?.areaKm2 ?? 8) - severeArea);
  const exposureMultiplier = 0.45 + (severityScore / 10) * 0.55;
  const weightedPeople = (severeArea * 0.92 + highArea * 0.42) * baselineDensityPerKm2 * exposureMultiplier;
  return Math.max(250, Math.round(weightedPeople / 100) * 100);
}

export function extractJsonFromText<T>(rawText: string): T | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();

  // Direct parse
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Strip markdown code fence
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as T;
    } catch {
      // Continue to brace extraction
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as T;
    } catch {
      return null;
    }
  }
  return null;
}

export function buildEmergencyAlerts(params: {
  location: string;
  severityScore: number;
  hazardLevel: HazardLevel;
  rain24hMm: number;
  evacuationDirection: string;
  shelterName?: string;
}): Record<AlertLanguage, string> {
  const shelterNote = params.shelterName ? params.shelterName : 'nearest designated high-ground relief camp';
  const score = params.severityScore.toFixed(1);

  const enRainPhrase =
    params.rain24hMm >= 30
      ? `Heavy rainfall of ${params.rain24hMm.toFixed(0)} mm recorded in 24h with elevated river flow.`
      : params.rain24hMm >= 5
        ? `Moderate rainfall of ${params.rain24hMm.toFixed(0)} mm recorded in 24h; monitor drainage and river levels.`
        : `${params.rain24hMm.toFixed(0)} mm rainfall recorded in 24h; pre-emptive river-basin monitoring advisory active.`;

  const hiRainPhrase =
    params.rain24hMm >= 30
      ? `पिछले 24 घंटों में ${params.rain24hMm.toFixed(0)} मिमी भारी वर्षा और तेज़ नदी प्रवाह दर्ज किया गया है।`
      : params.rain24hMm >= 5
        ? `पिछले 24 घंटों में ${params.rain24hMm.toFixed(0)} मिमी मध्यम वर्षा दर्ज की गई है; जल स्तर पर निगरानी रखें।`
        : `पिछले 24 घंटों में ${params.rain24hMm.toFixed(0)} मिमी वर्षा दर्ज हुई है; एहतियाती नदी-बेसिन निगरानी सलाह जारी है।`;

  const guRainPhrase =
    params.rain24hMm >= 30
      ? `છેલ્લા 24 કલાકમાં ${params.rain24hMm.toFixed(0)} મીમી ભારે વરસાદ અને નદીના વધતા પ્રવાહની નોંધ થઈ છે.`
      : params.rain24hMm >= 5
        ? `છેલ્લા 24 કલાકમાં ${params.rain24hMm.toFixed(0)} મીમી મધ્યમ વરસાદ નોંધાયો છે; જળસ્તર પર નજર રાખો.`
        : `છેલ્લા 24 કલાકમાં ${params.rain24hMm.toFixed(0)} મીમી વરસાદ નોંધાયો છે; સાવચેતીરૂપે નદી-બેસિન મોનિટરિંગ સૂચના સક્રિય છે.`;

  return {
    en: `URGENT FLOOD ADVISORY — ${params.location}. Hazard level: ${params.hazardLevel} (${score}/10). ${enRainPhrase} Avoid low-lying roads and underpasses. Move immediately toward ${params.evacuationDirection} and assemble at ${shelterNote}. For rescue assistance contact District Emergency Control (1077 / 112).`,
    hi: `अत्यावश्यक बाढ़ चेतावनी — ${params.location}। खतरा स्तर: ${params.hazardLevel} (${score}/10)। ${hiRainPhrase} निचले रास्तों और अंडरपास से दूर रहें। तुरंत ${params.evacuationDirection} की ओर ऊँचे स्थान पर जाएँ और निकटतम राहत शिविर (${shelterNote}) में शरण लें। आपात सहायता हेतु जिला नियंत्रण कक्ष (1077 / 112) पर संपर्क करें।`,
    gu: `તાત્કાલિક પૂર ચેતવણી — ${params.location}. જોખમ સ્તર: ${params.hazardLevel} (${score}/10). ${guRainPhrase} નીચાણવાળા રસ્તા અને અંડરપાસથી દૂર રહો. તાત્કાલિક ${params.evacuationDirection} તરફ ઊંચા વિસ્તારમાં ખસો અને નજીકના રાહત કેન્દ્ર (${shelterNote}) પર પહોંચો. કટોકટી સહાય માટે જિલ્લા કંટ્રોલ રૂમ (1077 / 112) પર સંપર્ક કરો.`,
  };
}
