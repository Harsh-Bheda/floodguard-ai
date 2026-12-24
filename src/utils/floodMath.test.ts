import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmergencyAlerts,
  classifyInfrastructureExposure,
  computeSeverityScore,
  distanceKm,
  estimateAffectedPopulation,
  extractJsonFromText,
  generateFloodRiskPolygons,
  getHazardLevel,
  pointInPolygon,
} from './floodMath';

test('distanceKm computes reasonable distance between Surat and Mumbai', () => {
  const d = distanceKm({ lat: 21.1702, lng: 72.8311 }, { lat: 19.076, lng: 72.8777 });
  assert.ok(d > 220 && d < 250, `Expected ~233km, got ${d}`);
});

test('computeSeverityScore scales cleanly between 1 and 10', () => {
  const low = computeSeverityScore({ rain24hMm: 4, rain72hMm: 10, dischargeRatio: 0.4 });
  const severe = computeSeverityScore({
    rain24hMm: 185,
    rain72hMm: 390,
    dischargeRatio: 2.6,
    visionDepthMaxCm: 140,
    debrisOrLandslide: true,
    atRiskHospitals: 3,
  });
  assert.ok(low >= 1 && low <= 4, `Expected low severity, got ${low}`);
  assert.ok(severe >= 9 && severe <= 10, `Expected critical severity, got ${severe}`);
  assert.equal(getHazardLevel(severe), 'Critical');
  assert.equal(getHazardLevel(low), 'Low');
});

test('generateFloodRiskPolygons outputs 3 ordered concentric zones with valid coords', () => {
  const polygons = generateFloodRiskPolygons({ lat: 21.1702, lng: 72.8311 }, 140, 2.2);
  assert.equal(polygons.length, 3);
  assert.equal(polygons[0].level, 'moderate');
  assert.equal(polygons[1].level, 'high');
  assert.equal(polygons[2].level, 'severe');
  assert.ok(polygons[0].areaKm2 > polygons[1].areaKm2);
  assert.ok(polygons[1].areaKm2 > polygons[2].areaKm2);

  // Center point must sit inside severe zone
  assert.equal(pointInPolygon({ lat: 21.1702, lng: 72.8311 }, polygons[2].coordinates), true);
  assert.equal(
    classifyInfrastructureExposure({ lat: 21.1702, lng: 72.8311 }, polygons),
    'Inside Severe Zone'
  );
  // Far point should be Clear Buffer
  assert.equal(
    classifyInfrastructureExposure({ lat: 21.5, lng: 73.5 }, polygons),
    'Clear Buffer'
  );
});

test('estimateAffectedPopulation returns positive rounded population figure', () => {
  const polygons = generateFloodRiskPolygons({ lat: 26.1445, lng: 91.7362 }, 150, 2.3);
  const pop = estimateAffectedPopulation(polygons, 4100, 8.5);
  assert.ok(pop >= 1000, `Expected substantial affected pop, got ${pop}`);
  assert.equal(pop % 100, 0);
});

test('extractJsonFromText handles fenced markdown and raw JSON', () => {
  const parsed = extractJsonFromText<{ ok: boolean; depth: number }>('```json\n{"ok":true,"depth":95}\n```');
  assert.deepEqual(parsed, { ok: true, depth: 95 });
  const noisy = extractJsonFromText<{ score: number }>('Analysis result:\n{"score": 8.4}\nEnd.');
  assert.deepEqual(noisy, { score: 8.4 });
  assert.equal(extractJsonFromText('no json here'), null);
});

test('buildEmergencyAlerts produces English, Hindi, and Gujarati alert strings', () => {
  const heavy = buildEmergencyAlerts({
    location: 'Surat, Gujarat',
    severityScore: 8.4,
    hazardLevel: 'Severe',
    rain24hMm: 142,
    evacuationDirection: 'North-West elevated corridor',
    shelterName: 'Municipal Hall',
  });
  assert.ok(heavy.en.includes('Heavy rainfall'));
  assert.ok(heavy.hi.includes('अत्यावश्यक बाढ़ चेतावनी'));
  assert.ok(heavy.gu.includes('તાત્કાલિક પૂર ચેતવણી'));

  const dry = buildEmergencyAlerts({
    location: 'Surat, Gujarat',
    severityScore: 3.7,
    hazardLevel: 'Moderate',
    rain24hMm: 0,
    evacuationDirection: 'North-West elevated corridor',
  });
  assert.ok(!dry.en.includes('Heavy rainfall'));
  assert.ok(dry.en.includes('pre-emptive river-basin monitoring'));
});
