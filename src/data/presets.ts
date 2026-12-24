import type { PresetScenario } from '../types/flood';

export const PRESET_SCENARIOS: PresetScenario[] = [
  {
    id: 'gujarat-surat',
    name: 'Gujarat Monsoon Flood',
    shortName: 'Gujarat Monsoon',
    city: 'Surat',
    region: 'Tapi River Basin, Gujarat',
    coordinates: { lat: 21.1702, lng: 72.8311 },
    zoom: 12,
    imageUrl: '/src/assets/images/flood_gujarat_monsoon_1798003085789.jpg',
    imageCaption: 'Aerial drone view · Urban arterial inundation & submerged vehicles (Surat)',
    hazardContext: 'Urban monsoon waterlogging coupled with high Tapi River weir discharge',
    defaultElevationM: 13,
    baselinePopDensityPerKm2: 6800,
  },
  {
    id: 'assam-guwahati',
    name: 'Assam River Overflow',
    shortName: 'Assam Overflow',
    city: 'Guwahati',
    region: 'Brahmaputra Valley, Assam',
    coordinates: { lat: 26.1445, lng: 91.7362 },
    zoom: 12,
    imageUrl: '/src/assets/images/flood_assam_river_1798003083947.jpg',
    imageCaption: 'Aerial drone view · Brahmaputra embankment breach & rural floodplains (Assam)',
    hazardContext: 'Sustained Brahmaputra basin overflow submerging peri-urban settlements and highways',
    defaultElevationM: 55,
    baselinePopDensityPerKm2: 4100,
  },
  {
    id: 'kerala-wayanad',
    name: 'Kerala Landslide/Flood',
    shortName: 'Kerala Landslide',
    city: 'Wayanad',
    region: 'Western Ghats / Meppadi, Kerala',
    coordinates: { lat: 11.6854, lng: 76.132 },
    zoom: 12,
    imageUrl: '/src/assets/images/flood_kerala_landslide_1798003086677.jpg',
    imageCaption: 'Ground-level field photo · Flash flood runoff & hillside mudslide (Wayanad)',
    hazardContext: 'Extreme orographic rainfall causing flash floods, slope failure, and blocked ghat roads',
    defaultElevationM: 760,
    baselinePopDensityPerKm2: 1450,
  },
];

export const QUICK_CITY_FALLBACKS: Array<{
  keywords: string[];
  label: string;
  region: string;
  lat: number;
  lng: number;
}> = [
  { keywords: ['surat'], label: 'Surat, Gujarat', region: 'Tapi River Basin', lat: 21.1702, lng: 72.8311 },
  { keywords: ['ahmedabad'], label: 'Ahmedabad, Gujarat', region: 'Sabarmati Basin', lat: 23.0225, lng: 72.5714 },
  { keywords: ['vadodara', 'baroda'], label: 'Vadodara, Gujarat', region: 'Vishwamitri Basin', lat: 22.3072, lng: 73.1812 },
  { keywords: ['guwahati'], label: 'Guwahati, Assam', region: 'Brahmaputra Valley', lat: 26.1445, lng: 91.7362 },
  { keywords: ['wayanad', 'meppadi'], label: 'Wayanad, Kerala', region: 'Western Ghats', lat: 11.6854, lng: 76.132 },
  { keywords: ['kochi', 'ernakulam'], label: 'Kochi, Kerala', region: 'Periyar Delta', lat: 9.9312, lng: 76.2673 },
  { keywords: ['mumbai', 'bombay'], label: 'Mumbai, Maharashtra', region: 'Mithi River Coast', lat: 19.076, lng: 72.8777 },
  { keywords: ['chennai'], label: 'Chennai, Tamil Nadu', region: 'Adyar Basin', lat: 13.0827, lng: 80.2707 },
  { keywords: ['patna'], label: 'Patna, Bihar', region: 'Ganga Floodplain', lat: 25.5941, lng: 85.1376 },
  { keywords: ['kolkata'], label: 'Kolkata, West Bengal', region: 'Hooghly Basin', lat: 22.5726, lng: 88.3639 },
  { keywords: ['delhi'], label: 'New Delhi', region: 'Yamuna Floodplain', lat: 28.6139, lng: 77.209 },
  { keywords: ['bangalore', 'bengaluru'], label: 'Bengaluru, Karnataka', region: 'Vrishabhavathi Basin', lat: 12.9716, lng: 77.5946 },
  { keywords: ['hyderabad'], label: 'Hyderabad, Telangana', region: 'Musi River Basin', lat: 17.385, lng: 78.4867 },
  { keywords: ['houston'], label: 'Houston, Texas', region: 'Gulf Coast Bayou', lat: 29.7604, lng: -95.3698 },
  { keywords: ['miami'], label: 'Miami, Florida', region: 'Biscayne Coast', lat: 25.7617, lng: -80.1918 },
];
