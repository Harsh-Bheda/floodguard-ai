export type MapLayerId = 'esri-satellite' | 'nasa-modis' | 'osm';

export type AlertLanguage = 'en' | 'hi' | 'gu';

export type AgentId = 'satellite' | 'vision' | 'geospatial' | 'response';

export type AgentStatus = 'idle' | 'running' | 'completed' | 'warning' | 'error';

export type HazardLevel = 'Low' | 'Moderate' | 'High' | 'Severe' | 'Critical';

export type DataSourceMode = 'live' | 'fallback';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface PresetScenario {
  id: string;
  name: string;
  shortName: string;
  city: string;
  region: string;
  coordinates: Coordinates;
  zoom: number;
  imageUrl: string;
  imageCaption: string;
  hazardContext: string;
  defaultElevationM: number;
  baselinePopDensityPerKm2: number;
}

export interface WeatherTelemetry {
  source: DataSourceMode;
  sourceNote: string;
  fetchedAt: string;
  currentPrecipitationMm: number;
  rain24hMm: number;
  rain72hMm: number;
  humidityPct: number;
  windSpeedKmh: number;
  temperatureC: number;
  riverDischargeM3s: number;
  riverDischargeMeanM3s: number;
  riverDischargeMaxM3s: number;
  dischargeRatio: number;
  hourlyRain: Array<{ time: string; mm: number }>;
  dailyDischarge: Array<{ date: string; m3s: number }>;
}

export interface RiskPolygon {
  id: string;
  level: 'severe' | 'high' | 'moderate';
  label: string;
  estimatedDepthM: string;
  areaKm2: number;
  coordinates: Array<[number, number]>;
}

export interface InfrastructureItem {
  id: string;
  name: string;
  category: 'hospital' | 'shelter' | 'road';
  lat: number;
  lng: number;
  distanceKm: number;
  exposure: 'Inside Severe Zone' | 'High Risk Zone' | 'Moderate Watch' | 'Clear Buffer';
  notes?: string;
}

export interface InfrastructureAssessment {
  source: DataSourceMode;
  sourceNote: string;
  fetchedAt: string;
  items: InfrastructureItem[];
  atRiskHospitals: number;
  atRiskShelters: number;
  atRiskRoads: number;
  estimatedAffectedPop: number;
  estimatedAreaKm2: number;
}

export interface VisionAnalysis {
  source: 'live-gemini' | 'estimated-fallback';
  sourceNote: string;
  analyzedAt: string;
  imageLabel: string;
  estimatedDepthCm: { min: number; max: number };
  estimatedDepthLabel: string;
  hazardLevel: HazardLevel;
  confidencePct: number;
  submergedRoads: boolean;
  submergedVehicles: boolean;
  debrisOrLandslide: boolean;
  detectedFeatures: string[];
  summary: string;
}

export interface EmergencyPlan {
  source: 'live-gemini' | 'estimated-fallback';
  sourceNote: string;
  generatedAt: string;
  severityScore: number; // 1 - 10
  severityLabel: HazardLevel;
  evacuationDirections: string[];
  priorityActions: Array<{
    order: number;
    title: string;
    detail: string;
    timeframe: string;
    unit: string;
  }>;
  alerts: Record<AlertLanguage, string>;
}

export interface AgentLogEntry {
  id: string;
  agentId: AgentId;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface AgentStepState {
  id: AgentId;
  index: number;
  name: string;
  role: string;
  status: AgentStatus;
  summary: string;
  durationMs?: number;
  sourceLabel?: string;
}

export interface ActiveIncident {
  id: string;
  location: string;
  region: string;
  coordinates: Coordinates;
  severityScore: number;
  hazardLevel: HazardLevel;
  rain24hMm: number;
  riverDischargeM3s: number;
  estimatedAffectedPop: number;
  updatedAt: string;
  source: DataSourceMode;
}

export interface BroadcastAlert {
  id: string;
  incidentId: string;
  location: string;
  severity: number;
  language: AlertLanguage;
  message: string;
  dispatchedAt: string;
  mode: 'telegram-live' | 'preview-broadcast';
  messageId: string;
  coordinates?: Coordinates;
}

export interface DashboardEvent {
  id: string;
  type: 'assessment' | 'alert' | 'agent' | 'system';
  timestamp: string;
  location: string;
  summary: string;
}

export interface ServerStateSnapshot {
  clientId: string;
  operatorCount: number;
  incidents: ActiveIncident[];
  alerts: BroadcastAlert[];
  events: DashboardEvent[];
  geminiConfigured: boolean;
  telegramConfigured: boolean;
}
