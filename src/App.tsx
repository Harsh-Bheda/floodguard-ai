import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  Send,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Building2,
  Home,
  Route,
  Radio,
  Map as MapIcon,
  Terminal,
  Eye,
  ShieldAlert,
  Navigation,
  Users,
  X,
  Loader2,
} from 'lucide-react';
import { FloodMap } from './components/FloodMap';
import { AgentTerminal } from './components/AgentTerminal';
import { VisionUploadPanel } from './components/VisionUploadPanel';
import { TelemetryCharts } from './components/TelemetryCharts';
import { BroadcastModal } from './components/BroadcastModal';
import { PrintReport } from './components/PrintReport';
import { useDisasterSocket } from './hooks/useDisasterSocket';
import { PRESET_SCENARIOS } from './data/presets';
import {
  analyzeFloodImageWithGemini,
  dispatchTelegramAlert,
  fetchOpenMeteoWeather,
  fetchOverpassInfrastructure,
  generateEmergencyPlanWithGemini,
  geocodeCity,
} from './services/api';
import { generateFloodRiskPolygons } from './utils/floodMath';
import type {
  ActiveIncident,
  AgentId,
  AgentLogEntry,
  AgentStepState,
  AlertLanguage,
  Coordinates,
  EmergencyPlan,
  InfrastructureAssessment,
  MapLayerId,
  RiskPolygon,
  VisionAnalysis,
  WeatherTelemetry,
} from './types/flood';

type RightTab = 'agents' | 'vision' | 'impact' | 'response' | 'live';

const INITIAL_AGENTS: AgentStepState[] = [
  {
    id: 'satellite',
    index: 1,
    name: 'Satellite & Weather Agent',
    role: 'Live rainfall & river discharge analysis',
    status: 'idle',
    summary: 'Waiting for sector selection to query Open-Meteo APIs and render flood risk polygons.',
  },
  {
    id: 'vision',
    index: 2,
    name: 'Multimodal Vision Agent',
    role: 'Drone / ground photo depth estimation',
    status: 'idle',
    summary: 'Ready to analyze uploaded or preset flood imagery via /api/gemini.',
  },
  {
    id: 'geospatial',
    index: 3,
    name: 'Geospatial Impact Agent',
    role: 'Hospital, shelter & road exposure check',
    status: 'idle',
    summary: 'Cross-checks flood polygons against OpenStreetMap Overpass infrastructure within 5 km.',
  },
  {
    id: 'response',
    index: 4,
    name: 'Emergency Response Agent',
    role: 'Severity score, evacuation & multilingual alert',
    status: 'idle',
    summary: 'Generates prioritized rescue plan with English, Hindi, and Gujarati advisories.',
  },
];

function nowTimeStr(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

const DEFAULT_PRESET = PRESET_SCENARIOS[0];

export default function App() {
  const socket = useDisasterSocket();

  // Map & selected sector state
  const [activeLayer, setActiveLayer] = useState<MapLayerId>('esri-satellite');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(DEFAULT_PRESET.id);
  const [center, setCenter] = useState<Coordinates>(DEFAULT_PRESET.coordinates);
  const [zoom, setZoom] = useState<number>(DEFAULT_PRESET.zoom);
  const [locationLabel, setLocationLabel] = useState<string>(`${DEFAULT_PRESET.city}, Gujarat`);
  const [regionLabel, setRegionLabel] = useState<string>(DEFAULT_PRESET.region);
  const [popDensity, setPopDensity] = useState<number>(DEFAULT_PRESET.baselinePopDensityPerKm2);

  // Search bar
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState<boolean>(false);

  // Vision photo state
  const [imageUrl, setImageUrl] = useState<string>(DEFAULT_PRESET.imageUrl);
  const [imageLabel, setImageLabel] = useState<string>(DEFAULT_PRESET.imageCaption);

  // 4-agent workflow outputs
  const [agents, setAgents] = useState<AgentStepState[]>(INITIAL_AGENTS);
  const [logs, setLogs] = useState<AgentLogEntry[]>([]);
  const [isAssessing, setIsAssessing] = useState<boolean>(false);
  const [isVisionRunning, setIsVisionRunning] = useState<boolean>(false);

  const [weather, setWeather] = useState<WeatherTelemetry | null>(null);
  const [polygons, setPolygons] = useState<RiskPolygon[]>([]);
  const [infra, setInfra] = useState<InfrastructureAssessment | null>(null);
  const [vision, setVision] = useState<VisionAnalysis | null>(null);
  const [plan, setPlan] = useState<EmergencyPlan | null>(null);

  // UI controls
  const [activeTab, setActiveTab] = useState<RightTab>('agents');
  const [mobileView, setMobileView] = useState<'map' | 'panel'>('panel');
  const [selectedLanguage, setSelectedLanguage] = useState<AlertLanguage>('en');
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [isBroadcasting, setIsBroadcasting] = useState<boolean>(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'info' | 'error'; title: string; detail: string } | null>(null);

  const runCounterRef = useRef<number>(0);
  const panelScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (panelScrollRef.current) {
      panelScrollRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  const showToast = useCallback(
    (kind: 'success' | 'info' | 'error', title: string, detail: string) => {
      setToast({ kind, title, detail });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const appendLog = useCallback(
    (agentId: AgentId, level: AgentLogEntry['level'], message: string) => {
      setLogs((prev) => [
        ...prev.slice(-90),
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          agentId,
          timestamp: nowTimeStr(),
          level,
          message,
        },
      ]);
    },
    []
  );

  const updateAgent = useCallback((id: AgentId, patch: Partial<AgentStepState>) => {
    setAgents((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }, []);

  const runAssessment = useCallback(
    async (opts: {
      incidentId: string;
      coords: Coordinates;
      location: string;
      region: string;
      imageUrl: string;
      imageLabel: string;
      presetId?: string;
      baselinePopDensity: number;
    }) => {
      const runId = ++runCounterRef.current;
      const isStale = () => runCounterRef.current !== runId;

      setIsAssessing(true);
      setAgents(
        INITIAL_AGENTS.map((a) => ({
          ...a,
          status: 'idle',
          durationMs: undefined,
          sourceLabel: undefined,
        }))
      );
      setLogs([]);

      // ---- Agent 1: Satellite & Weather ----
      const t1 = performance.now();
      updateAgent('satellite', {
        status: 'running',
        summary: `Querying Open-Meteo rainfall & river discharge for ${opts.location}…`,
      });
      appendLog('satellite', 'info', `Fetching live rainfall & discharge at ${opts.coords.lat.toFixed(4)}, ${opts.coords.lng.toFixed(4)}`);

      const weatherData = await fetchOpenMeteoWeather(opts.coords, opts.presetId);
      if (isStale()) return;

      const generatedPolygons = generateFloodRiskPolygons(
        opts.coords,
        weatherData.rain24hMm,
        weatherData.dischargeRatio
      );
      setWeather(weatherData);
      setPolygons(generatedPolygons);

      const d1 = Math.round(performance.now() - t1);
      updateAgent('satellite', {
        status: weatherData.source === 'live' ? 'completed' : 'warning',
        durationMs: d1,
        sourceLabel: weatherData.sourceNote,
        summary: `24h rain ${weatherData.rain24hMm.toFixed(1)} mm · Discharge ${weatherData.riverDischargeM3s} m³/s (${weatherData.dischargeRatio}× mean). Plotted 3 flood zones.`,
      });
      appendLog(
        'satellite',
        weatherData.source === 'live' ? 'success' : 'warn',
        `Rain ${weatherData.rain24hMm}mm/24h, river flow ${weatherData.riverDischargeM3s} m³/s (${weatherData.source}). Risk polygons overlaid.`
      );

      // ---- Agent 2: Multimodal Vision ----
      const t2 = performance.now();
      updateAgent('vision', {
        status: 'running',
        summary: 'Sending flood photo to /api/gemini for water depth & hazard detection…',
      });
      appendLog('vision', 'info', `Inspecting image: ${opts.imageLabel}`);

      const visionData = await analyzeFloodImageWithGemini({
        imageUrl: opts.imageUrl,
        imageLabel: opts.imageLabel,
        location: opts.location,
        presetId: opts.presetId,
      });
      if (isStale()) return;

      setVision(visionData);
      const d2 = Math.round(performance.now() - t2);
      updateAgent('vision', {
        status: visionData.source === 'live-gemini' ? 'completed' : 'warning',
        durationMs: d2,
        sourceLabel: visionData.sourceNote,
        summary: `Depth ${visionData.estimatedDepthLabel} · Visual hazard ${visionData.hazardLevel}. Roads submerged: ${visionData.submergedRoads ? 'Yes' : 'No'}.`,
      });
      appendLog(
        'vision',
        visionData.source === 'live-gemini' ? 'success' : 'warn',
        `Depth ${visionData.estimatedDepthLabel}, hazard ${visionData.hazardLevel} (${visionData.source}).`
      );

      // ---- Agent 3: Geospatial Impact ----
      const t3 = performance.now();
      updateAgent('geospatial', {
        status: 'running',
        summary: 'Querying OpenStreetMap Overpass API for hospitals, shelters & major roads within 5 km…',
      });
      appendLog('geospatial', 'info', 'Querying Overpass API within 5,000 m radius…');

      const roughSeverity = Math.min(10, Math.max(2, weatherData.rain24hMm / 25 + weatherData.dischargeRatio * 2.2));
      const infraData = await fetchOverpassInfrastructure(
        opts.coords,
        opts.location,
        generatedPolygons,
        opts.baselinePopDensity,
        roughSeverity
      );
      if (isStale()) return;

      setInfra(infraData);
      const d3 = Math.round(performance.now() - t3);
      updateAgent('geospatial', {
        status: infraData.source === 'live' ? 'completed' : 'warning',
        durationMs: d3,
        sourceLabel: infraData.sourceNote,
        summary: `${infraData.atRiskHospitals} hospital(s), ${infraData.atRiskShelters} shelter(s), ${infraData.atRiskRoads} road(s) exposed · ~${infraData.estimatedAffectedPop.toLocaleString()} affected.`,
      });
      appendLog(
        'geospatial',
        infraData.source === 'live' ? 'success' : 'warn',
        `Mapped ${infraData.items.length} facilities (${infraData.atRiskHospitals} hospitals at risk, ${infraData.source}).`
      );

      // ---- Agent 4: Emergency Response ----
      const t4 = performance.now();
      updateAgent('response', {
        status: 'running',
        summary: 'Synthesizing Severity Score (1–10), evacuation directions & EN/HI/GU alerts…',
      });
      appendLog('response', 'info', 'Generating rescue action plan and multilingual public alerts…');

      const planData = await generateEmergencyPlanWithGemini({
        location: opts.location,
        region: opts.region,
        weather: weatherData,
        vision: visionData,
        infra: infraData,
        coordinates: opts.coords,
      });
      if (isStale()) return;

      setPlan(planData);
      const d4 = Math.round(performance.now() - t4);
      updateAgent('response', {
        status: planData.source === 'live-gemini' ? 'completed' : 'warning',
        durationMs: d4,
        sourceLabel: planData.sourceNote,
        summary: `Severity ${planData.severityScore.toFixed(1)}/10 (${planData.severityLabel}). Action plan & EN/HI/GU advisories ready for HITL review.`,
      });
      appendLog(
        'response',
        planData.source === 'live-gemini' ? 'success' : 'warn',
        `Completed action plan · Severity ${planData.severityScore.toFixed(1)}/10 (${planData.severityLabel}).`
      );

      // Publish live incident assessment over WebSocket to all connected dashboards
      socket.reportIncident({
        id: opts.incidentId,
        location: opts.location,
        region: opts.region,
        coordinates: opts.coords,
        severityScore: planData.severityScore,
        rain24hMm: weatherData.rain24hMm,
        riverDischargeM3s: weatherData.riverDischargeM3s,
        estimatedAffectedPop: infraData.estimatedAffectedPop,
        source: weatherData.source,
      });
      socket.sendAgentProgress(
        opts.location,
        `4-agent assessment completed (${planData.severityLabel}, ${planData.severityScore.toFixed(1)}/10).`
      );

      setIsAssessing(false);
    },
    [appendLog, socket, updateAgent]
  );

  // Run initial default preset assessment once on mount
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    void runAssessment({
      incidentId: DEFAULT_PRESET.id,
      coords: DEFAULT_PRESET.coordinates,
      location: `${DEFAULT_PRESET.city}, Gujarat`,
      region: DEFAULT_PRESET.region,
      imageUrl: DEFAULT_PRESET.imageUrl,
      imageLabel: DEFAULT_PRESET.imageCaption,
      presetId: DEFAULT_PRESET.id,
      baselinePopDensity: DEFAULT_PRESET.baselinePopDensityPerKm2,
    });
  }, [runAssessment]);

  const handleSelectPreset = (presetId: string) => {
    const preset = PRESET_SCENARIOS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setCenter(preset.coordinates);
    setZoom(preset.zoom);
    const fullLabel = `${preset.city}, ${preset.region.split(',').pop()?.trim() || ''}`.replace(/,\s*$/, '');
    setLocationLabel(fullLabel);
    setRegionLabel(preset.region);
    setPopDensity(preset.baselinePopDensityPerKm2);
    setImageUrl(preset.imageUrl);
    setImageLabel(preset.imageCaption);
    setSearchError(null);
    void runAssessment({
      incidentId: preset.id,
      coords: preset.coordinates,
      location: fullLabel,
      region: preset.region,
      imageUrl: preset.imageUrl,
      imageLabel: preset.imageCaption,
      presetId: preset.id,
      baselinePopDensity: preset.baselinePopDensityPerKm2,
    });
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchInput.trim()) return;
    setSearchError(null);
    setIsSearching(true);
    try {
      const geo = await geocodeCity(searchInput);
      const matchedPreset = PRESET_SCENARIOS.find(
        (p) => Math.hypot(p.coordinates.lat - geo.coordinates.lat, p.coordinates.lng - geo.coordinates.lng) < 0.25
      );
      setSelectedPresetId(matchedPreset?.id ?? null);
      setCenter(geo.coordinates);
      setZoom(12);
      setLocationLabel(geo.label);
      setRegionLabel(geo.region);
      setPopDensity(matchedPreset?.baselinePopDensityPerKm2 ?? 3200);
      setSearchInput('');
      void runAssessment({
        incidentId: matchedPreset?.id ?? `custom-${geo.coordinates.lat.toFixed(2)}-${geo.coordinates.lng.toFixed(2)}`,
        coords: geo.coordinates,
        location: geo.label,
        region: geo.region,
        imageUrl: matchedPreset?.imageUrl ?? imageUrl,
        imageLabel: matchedPreset?.imageCaption ?? imageLabel,
        presetId: matchedPreset?.id,
        baselinePopDensity: matchedPreset?.baselinePopDensityPerKm2 ?? 3200,
      });
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Unable to find location.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleMapClick = useCallback(
    (coords: Coordinates) => {
      const label = `Sector ${coords.lat.toFixed(3)}°N, ${coords.lng.toFixed(3)}°E`;
      setSelectedPresetId(null);
      setCenter(coords);
      setLocationLabel(label);
      setRegionLabel('Custom Map Selection');
      setSearchError(null);
      void runAssessment({
        incidentId: `map-${coords.lat.toFixed(2)}-${coords.lng.toFixed(2)}`,
        coords,
        location: label,
        region: 'Custom Map Selection',
        imageUrl,
        imageLabel,
        baselinePopDensity: 2800,
      });
    },
    [imageLabel, imageUrl, runAssessment]
  );

  const handleSelectIncidentPin = useCallback(
    (inc: ActiveIncident) => {
      const preset = PRESET_SCENARIOS.find((p) => p.id === inc.id);
      setSelectedPresetId(preset?.id ?? null);
      setCenter(inc.coordinates);
      setLocationLabel(inc.location);
      setRegionLabel(inc.region);
      if (preset) {
        setImageUrl(preset.imageUrl);
        setImageLabel(preset.imageCaption);
        setPopDensity(preset.baselinePopDensityPerKm2);
      }
      void runAssessment({
        incidentId: inc.id,
        coords: inc.coordinates,
        location: inc.location,
        region: inc.region,
        imageUrl: preset?.imageUrl ?? imageUrl,
        imageLabel: preset?.imageCaption ?? imageLabel,
        presetId: preset?.id,
        baselinePopDensity: preset?.baselinePopDensityPerKm2 ?? popDensity,
      });
    },
    [imageLabel, imageUrl, popDensity, runAssessment]
  );

  const handleVisionUpload = (dataUrl: string, fileName: string) => {
    setImageUrl(dataUrl);
    setImageLabel(`Uploaded photo · ${fileName}`);
    void runVisionReanalysis(dataUrl, `Uploaded photo · ${fileName}`, false);
  };

  const runVisionReanalysis = async (
    targetUrl = imageUrl,
    targetLabel = imageLabel,
    isPresetSample = Boolean(selectedPresetId)
  ) => {
    setIsVisionRunning(true);
    updateAgent('vision', {
      status: 'running',
      summary: 'Analyzing updated flood photo via /api/gemini…',
    });
    appendLog('vision', 'info', `Re-analyzing ${targetLabel}`);

    const result = await analyzeFloodImageWithGemini({
      imageUrl: targetUrl,
      imageLabel: targetLabel,
      location: locationLabel,
      presetId: isPresetSample ? selectedPresetId ?? undefined : undefined,
    });

    setVision(result);
    updateAgent('vision', {
      status: result.source === 'live-gemini' ? 'completed' : 'warning',
      sourceLabel: result.sourceNote,
      summary: `Depth ${result.estimatedDepthLabel} · Visual hazard ${result.hazardLevel}.`,
    });
    appendLog(
      'vision',
      result.source === 'live-gemini' ? 'success' : 'warn',
      `Vision update: ${result.estimatedDepthLabel} (${result.hazardLevel}).`
    );

    if (weather && infra) {
      const updatedPlan = await generateEmergencyPlanWithGemini({
        location: locationLabel,
        region: regionLabel,
        weather,
        vision: result,
        infra,
        coordinates: center,
      });
      setPlan(updatedPlan);
    }

    setIsVisionRunning(false);
  };

  const handleConfirmBroadcast = async (message: string, language: AlertLanguage) => {
    if (!plan) return;
    setIsBroadcasting(true);
    const result = await dispatchTelegramAlert({
      location: locationLabel,
      severity: plan.severityScore,
      message,
      language,
      incidentId: selectedPresetId ?? `sector-${center.lat.toFixed(2)}`,
      coordinates: center,
    });
    setIsBroadcasting(false);
    setModalOpen(false);
    if (result.ok) {
      socket.recordAlertLocally(result.alert);
      showToast(
        'success',
        'Alert Dispatched to Telegram',
        result.mode === 'telegram-live'
          ? `Delivered live (ID ${result.messageId}) and synced across dashboards.`
          : result.note
      );
    } else {
      showToast('error', 'Broadcast Failed', 'Could not dispatch emergency alert.');
    }
  };

  const handlePrintReport = () => {
    window.print();
  };

  const severityTone =
    !plan
      ? 'text-slate-300'
      : plan.severityScore >= 9
        ? 'text-red-400'
        : plan.severityScore >= 7
          ? 'text-orange-400'
          : plan.severityScore >= 5
            ? 'text-amber-400'
            : 'text-emerald-400';

  const wsLabel =
    socket.status === 'connected'
      ? `Live · ${socket.operatorCount}`
      : socket.status === 'connecting'
        ? 'Syncing'
        : 'Local';

  const wsDotColor =
    socket.status === 'connected'
      ? 'bg-emerald-400'
      : socket.status === 'connecting'
        ? 'bg-amber-400'
        : 'bg-slate-500';

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#080c12] text-slate-100">
      {/* Top Bar — Strict 3-zone command header */}
      <header className="no-print flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#1f2b3e] bg-[#0b1019] px-4 lg:gap-8 lg:px-5">
        {/* Zone 1: Brand wordmark */}
        <a
          href="#top"
          className="flex items-center gap-2 whitespace-nowrap shrink-0 text-base font-bold tracking-tight text-white"
        >
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-sky-500/20 text-sky-400 ring-1 ring-sky-400/40">
            <ShieldAlert className="h-3.5 w-3.5" />
          </span>
          FloodGuard AI
        </a>

        {/* Zone 2: Live city search bar (desktop/tablet inline) */}
        <form
          onSubmit={handleSearchSubmit}
          className="relative hidden min-w-0 flex-1 max-w-md items-center md:flex"
        >
          <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (searchError) setSearchError(null);
            }}
            placeholder="Search any city (e.g. Mumbai, Guwahati, Kochi)…"
            aria-label="Search city for flood assessment"
            className="h-9 w-full rounded-lg border border-[#243247] bg-[#0e141f] pl-9 pr-16 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isSearching || !searchInput.trim()}
            className="absolute right-1.5 rounded-md bg-[#1a2538] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-sky-500/25 hover:text-sky-200 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            {isSearching ? '…' : 'Assess'}
          </button>
        </form>

        {/* Zone 3: Single primary HITL action + live WS presence */}
        <div className="flex items-center gap-3 shrink-0">
          <div
            className="hidden items-center gap-1.5 font-mono text-[11px] text-slate-400 sm:flex whitespace-nowrap"
            title="Real-time WebSocket connection status and active operators"
          >
            <span className={`h-2 w-2 rounded-full ${wsDotColor}`} />
            <span>{wsLabel}</span>
          </div>
          <button
            type="button"
            disabled={!plan || isAssessing}
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Approve & Broadcast Alert</span>
            <span className="sm:hidden">Broadcast</span>
          </button>
        </div>
      </header>

      {/* Mobile city search row (< md) so search never crowds header buttons */}
      <form
        onSubmit={handleSearchSubmit}
        className="no-print relative flex shrink-0 items-center border-b border-[#1f2b3e] bg-[#0b1019] px-3 py-2 md:hidden"
      >
        <Search className="pointer-events-none absolute left-6 h-3.5 w-3.5 text-slate-400" />
        <input
          type="text"
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value);
            if (searchError) setSearchError(null);
          }}
          placeholder="Search any city (e.g. Mumbai, Kochi)…"
          aria-label="Search city for flood assessment (mobile)"
          className="h-9 w-full rounded-lg border border-[#243247] bg-[#0e141f] pl-9 pr-16 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={isSearching || !searchInput.trim()}
          className="absolute right-4.5 rounded-md bg-[#1a2538] px-2.5 py-1 text-[11px] font-medium text-slate-200 disabled:opacity-40 cursor-pointer whitespace-nowrap"
        >
          {isSearching ? '…' : 'Assess'}
        </button>
      </form>

      {/* Inline search error banner */}
      {searchError && (
        <div className="no-print flex items-center justify-between border-b border-red-500/30 bg-red-950/50 px-4 py-1.5 text-xs text-red-200">
          <span>{searchError}</span>
          <button
            type="button"
            onClick={() => setSearchError(null)}
            aria-label="Dismiss search error"
            className="text-red-300 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Mobile view switcher (< lg) */}
      <div className="no-print flex shrink-0 items-center gap-1 border-b border-[#1f2b3e] bg-[#0b1019] p-1.5 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileView('map')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium cursor-pointer ${
            mobileView === 'map' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'
          }`}
        >
          <MapIcon className="h-3.5 w-3.5" />
          Satellite Map
        </button>
        <button
          type="button"
          onClick={() => setMobileView('panel')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium cursor-pointer ${
            mobileView === 'panel' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'
          }`}
        >
          <Terminal className="h-3.5 w-3.5" />
          Agent Console
        </button>
      </div>

      {/* Main Split Command Center */}
      <main className="no-print flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left: Satellite Map Viewport */}
        <section
          className={`relative min-h-0 flex-1 lg:block ${
            mobileView === 'map' ? 'block' : 'hidden'
          }`}
          aria-label="Interactive flood satellite map"
        >
          <FloodMap
            center={center}
            zoom={zoom}
            locationLabel={locationLabel}
            activeLayer={activeLayer}
            onLayerChange={setActiveLayer}
            polygons={polygons}
            infrastructure={infra?.items ?? []}
            incidents={socket.incidents}
            onMapClick={handleMapClick}
            onSelectIncident={handleSelectIncidentPin}
            isAssessing={isAssessing}
          />
        </section>

        {/* Right: Agent Control & Report Panel */}
        <aside
          className={`flex min-h-0 w-full flex-col border-l border-[#1f2b3e] bg-[#0b1019] lg:flex lg:w-[490px] xl:w-[540px] ${
            mobileView === 'panel' ? 'flex flex-1 lg:flex-none' : 'hidden'
          }`}
          aria-label="Agent control and situation report panel"
        >
          {/* Quick-Test Presets Row */}
          <div className="shrink-0 border-b border-[#1f2b3e] px-4 py-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">Quick-Test Presets</span>
              <span className="font-mono text-[11px] text-slate-500 truncate">
                {regionLabel}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {PRESET_SCENARIOS.map((preset) => {
                const active = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isAssessing && active}
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`rounded-md border px-2 py-2 text-left text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                      active
                        ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                        : 'border-[#1f2b3e] bg-[#0e141f] text-slate-300 hover:border-[#2c3b54] hover:bg-[#141c2b] hover:text-white'
                    }`}
                    title={preset.name}
                  >
                    {preset.shortName}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4-Metric Telemetry Strip */}
          <div className="grid shrink-0 grid-cols-4 divide-x divide-[#1f2b3e] border-b border-[#1f2b3e] bg-[#0e141f]">
            <div className="px-3 py-2.5">
              <p className="text-[10px] text-slate-400">Severity</p>
              <p className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${severityTone}`}>
                {plan ? `${plan.severityScore.toFixed(1)}` : '—'}
                <span className="ml-0.5 text-[10px] font-normal text-slate-500">/10</span>
              </p>
            </div>
            <div className="px-3 py-2.5">
              <p className="text-[10px] text-slate-400">24h Rain</p>
              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-sky-300">
                {weather ? `${weather.rain24hMm.toFixed(0)}` : '—'}
                <span className="ml-0.5 text-[10px] font-normal text-slate-500">mm</span>
              </p>
            </div>
            <div className="px-3 py-2.5">
              <p className="text-[10px] text-slate-400">River Flow</p>
              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-amber-300">
                {weather ? `${Math.round(weather.riverDischargeM3s)}` : '—'}
                <span className="ml-0.5 text-[10px] font-normal text-slate-500">m³/s</span>
              </p>
            </div>
            <div className="px-3 py-2.5">
              <p className="text-[10px] text-slate-400">Exposed</p>
              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-100">
                {infra
                  ? infra.estimatedAffectedPop >= 1000
                    ? `${(infra.estimatedAffectedPop / 1000).toFixed(1)}k`
                    : `${infra.estimatedAffectedPop}`
                  : '—'}
              </p>
            </div>
          </div>

          {/* Panel Section Tabs */}
          <div
            className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[#1f2b3e] bg-[#0b1019] px-3 py-2"
            role="tablist"
            aria-label="Command panel sections"
          >
            {(
              [
                { id: 'agents', label: 'Agents', icon: Terminal },
                { id: 'vision', label: 'Vision', icon: Eye },
                { id: 'impact', label: 'Impact', icon: Building2 },
                { id: 'response', label: 'Response', icon: Navigation },
                { id: 'live', label: `Feed${socket.alerts.length ? ` (${socket.alerts.length})` : ''}`, icon: Radio },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1a2538] text-white'
                      : 'text-slate-400 hover:bg-[#141c2b] hover:text-slate-200'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${active ? 'text-sky-400' : 'text-slate-500'}`} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Scrollable Tab Body */}
          <div ref={panelScrollRef} className="min-h-0 flex-1 overflow-y-auto p-4">
            {activeTab === 'agents' && (
              <div className="space-y-4">
                <AgentTerminal agents={agents} logs={logs} />
                {weather && <TelemetryCharts weather={weather} />}
              </div>
            )}

            {activeTab === 'vision' && (
              <VisionUploadPanel
                imageUrl={imageUrl}
                imageLabel={imageLabel}
                analysis={vision}
                isAnalyzing={isVisionRunning || (isAssessing && agents[1].status === 'running')}
                onImageSelect={handleVisionUpload}
                onReanalyze={() => void runVisionReanalysis()}
              />
            )}

            {activeTab === 'impact' && (
              <div className="space-y-4">
                {infra ? (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-3">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                          <Building2 className="h-3.5 w-3.5 text-rose-400" />
                          Hospitals
                        </div>
                        <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                          {infra.atRiskHospitals}
                          <span className="ml-1 text-[11px] font-normal text-slate-500">at risk</span>
                        </p>
                      </div>
                      <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-3">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                          <Home className="h-3.5 w-3.5 text-emerald-400" />
                          Shelters
                        </div>
                        <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                          {infra.atRiskShelters}
                          <span className="ml-1 text-[11px] font-normal text-slate-500">at risk</span>
                        </p>
                      </div>
                      <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-3">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                          <Route className="h-3.5 w-3.5 text-amber-400" />
                          Roads
                        </div>
                        <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
                          {infra.atRiskRoads}
                          <span className="ml-1 text-[11px] font-normal text-slate-500">exposed</span>
                        </p>
                      </div>
                    </div>

                    <div className="overflow-hidden rounded-lg border border-[#1f2b3e] bg-[#0e141f]">
                      <div className="flex items-center justify-between border-b border-[#1f2b3e] px-3 py-2">
                        <span className="text-xs font-medium text-slate-200">
                          5 km Infrastructure Exposure
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {infra.estimatedAreaKm2} km² watch zone
                        </span>
                      </div>
                      <div className="divide-y divide-[#1f2b3e]">
                        {infra.items.map((item) => {
                          const expTone =
                            item.exposure === 'Inside Severe Zone'
                              ? 'text-red-400'
                              : item.exposure === 'High Risk Zone'
                                ? 'text-orange-400'
                                : item.exposure === 'Moderate Watch'
                                  ? 'text-amber-300'
                                  : 'text-emerald-400';
                          return (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs hover:bg-[#141c2b]"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium text-slate-100">{item.name}</p>
                                <p className="mt-0.5 text-[11px] text-slate-400 capitalize">
                                  {item.category}
                                  {item.notes ? ` · ${item.notes}` : ''}
                                </p>
                              </div>
                              <div className="shrink-0 text-right">
                                <p className={`text-[11px] font-medium ${expTone}`}>{item.exposure}</p>
                                <p className="font-mono text-[10px] tabular-nums text-slate-500">
                                  {item.distanceKm.toFixed(2)} km
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <p className="font-mono text-[10px] text-slate-500">
                      Source: {infra.sourceNote}
                    </p>
                  </>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-4 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                    Mapping nearby hospitals, emergency shelters, and major roads…
                  </div>
                )}
              </div>
            )}

            {activeTab === 'response' && (
              <div className="space-y-4">
                {plan ? (
                  <>
                    {/* Evacuation Directions */}
                    <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-3.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-100">
                          Safest Evacuation Directions
                        </h3>
                        <span className={`font-mono text-xs font-semibold ${severityTone}`}>
                          {plan.severityLabel} · {plan.severityScore.toFixed(1)}/10
                        </span>
                      </div>
                      <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-300">
                        {plan.evacuationDirections.map((dir, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="font-mono text-[11px] text-sky-400">→</span>
                            <span>{dir}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Prioritized Rescue Action Plan */}
                    <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f]">
                      <div className="border-b border-[#1f2b3e] px-3.5 py-2.5">
                        <h3 className="text-xs font-semibold text-slate-100">
                          Prioritized Rescue Action Plan
                        </h3>
                      </div>
                      <div className="divide-y divide-[#1f2b3e]">
                        {plan.priorityActions.map((act) => (
                          <div key={act.order} className="px-3.5 py-2.5">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-100">
                                {act.order}. {act.title}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-slate-400">
                                {act.timeframe}
                              </span>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-slate-400">
                              {act.detail}
                            </p>
                            <p className="mt-1 font-mono text-[10px] text-sky-400">
                              Lead: {act.unit}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Multilingual Emergency Alert Preview */}
                    <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-3.5">
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-100">
                          Public Emergency Alert
                        </h3>
                        <div
                          className="flex items-center gap-1 rounded-md border border-[#1f2b3e] bg-[#080c12] p-0.5"
                          role="group"
                          aria-label="Alert language selector"
                        >
                          {(
                            [
                              { id: 'en', label: 'EN' },
                              { id: 'hi', label: 'हिन्दी' },
                              { id: 'gu', label: 'ગુજરાતી' },
                            ] as const
                          ).map((lang) => (
                            <button
                              key={lang.id}
                              type="button"
                              aria-pressed={selectedLanguage === lang.id}
                              onClick={() => setSelectedLanguage(lang.id)}
                              className={`whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                                selectedLanguage === lang.id
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {lang.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="rounded-md border border-[#1f2b3e] bg-[#080c12] p-3 text-xs leading-relaxed text-slate-200">
                        {plan.alerts[selectedLanguage]}
                      </p>
                    </div>
                    <p className="font-mono text-[10px] text-slate-500">
                      Source: {plan.sourceNote}
                    </p>
                  </>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-4 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                    Generating rescue action plan and multilingual alerts…
                  </div>
                )}
              </div>
            )}

            {activeTab === 'live' && (
              <div className="space-y-4">
                {/* Connected Operators & WebSocket Stream */}
                <div className="flex items-center justify-between rounded-lg border border-[#1f2b3e] bg-[#0e141f] px-3.5 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${wsDotColor}`} />
                    <span className="font-medium text-slate-200">
                      {socket.status === 'connected'
                        ? 'Real-time WebSocket Stream Connected'
                        : socket.status === 'connecting'
                          ? 'Connecting to live stream…'
                          : 'Offline local mode (auto-reconnecting)'}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-slate-400">
                    <Users className="h-3.5 w-3.5" />
                    {socket.operatorCount}
                  </span>
                </div>

                {/* Regional Active Watches */}
                <div className="overflow-hidden rounded-lg border border-[#1f2b3e] bg-[#0e141f]">
                  <div className="border-b border-[#1f2b3e] px-3 py-2 text-xs font-medium text-slate-200">
                    Active Regional Watches
                  </div>
                  <div className="divide-y divide-[#1f2b3e]">
                    {socket.incidents.map((inc) => (
                      <button
                        key={inc.id}
                        type="button"
                        onClick={() => handleSelectIncidentPin(inc)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition-colors hover:bg-[#141c2b] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-100">{inc.location}</p>
                          <p className="mt-0.5 truncate text-[11px] text-slate-400">
                            {inc.region} · {inc.rain24hMm.toFixed(0)} mm rain
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${
                            inc.severityScore >= 8
                              ? 'text-red-400'
                              : inc.severityScore >= 6
                                ? 'text-amber-400'
                                : 'text-sky-400'
                          }`}
                        >
                          {inc.severityScore.toFixed(1)}/10
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Dispatched Alerts Log */}
                <div className="overflow-hidden rounded-lg border border-[#1f2b3e] bg-[#0e141f]">
                  <div className="border-b border-[#1f2b3e] px-3 py-2 text-xs font-medium text-slate-200">
                    Dispatched Alerts History
                  </div>
                  {socket.alerts.length === 0 ? (
                    <p className="px-3 py-4 text-xs text-slate-500">
                      No alerts broadcasted yet. Use &ldquo;Approve & Broadcast Alert&rdquo; to dispatch a verified public warning across connected dashboards.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#1f2b3e]">
                      {socket.alerts.map((al) => (
                        <div key={al.id} className="px-3 py-2.5 text-xs">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-semibold text-emerald-400">{al.location}</span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {al.language.toUpperCase()} · {new Date(al.dispatchedAt).toLocaleTimeString()}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-slate-300">
                            {al.message}
                          </p>
                          <p className="mt-1 font-mono text-[10px] text-slate-500">
                            {al.mode === 'telegram-live' ? 'Telegram Live' : 'Dashboard Broadcast'} · ID {al.messageId}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Live Stream Events */}
                <div className="overflow-hidden rounded-lg border border-[#1f2b3e] bg-[#0e141f]">
                  <div className="border-b border-[#1f2b3e] px-3 py-2 text-xs font-medium text-slate-200">
                    Operations Stream
                  </div>
                  <div className="max-h-[160px] divide-y divide-[#1f2b3e] overflow-y-auto">
                    {socket.events.length === 0 ? (
                      <p className="px-3 py-3 text-xs text-slate-500">Waiting for real-time updates…</p>
                    ) : (
                      socket.events.map((ev) => (
                        <div key={ev.id} className="px-3 py-2 text-[11px]">
                          <div className="flex justify-between gap-2 text-slate-400">
                            <span className="font-medium text-slate-200">{ev.location}</span>
                            <span className="font-mono tabular-nums text-[10px]">
                              {new Date(ev.timestamp).toLocaleTimeString()}
                            </span>
                          </div>
                          <p className="mt-0.5 text-slate-400">{ev.summary}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Persistent Bottom Panel Actions */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#1f2b3e] bg-[#0e141f] px-4 py-3">
            <button
              type="button"
              onClick={handlePrintReport}
              disabled={!weather && !plan}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c3b54] bg-[#141c2b] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1a2538] hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5 text-sky-400" />
              Download Situation Report (PDF/Print)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('response')}
              className="text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer whitespace-nowrap"
            >
              Review Alert
            </button>
          </div>
        </aside>
      </main>

      {/* Human-in-the-Loop Broadcast Modal */}
      {plan && (
        <BroadcastModal
          open={modalOpen}
          location={locationLabel}
          severity={plan.severityScore}
          hazardLevel={plan.severityLabel}
          selectedLanguage={selectedLanguage}
          alerts={plan.alerts}
          telegramConfigured={socket.telegramConfigured}
          isSending={isBroadcasting}
          onLanguageChange={setSelectedLanguage}
          onConfirm={(msg, lang) => void handleConfirmBroadcast(msg, lang)}
          onClose={() => setModalOpen(false)}
        />
      )}

      {/* Printable Situation Report (visible only during print/PDF export) */}
      <PrintReport
        locationLabel={locationLabel}
        regionLabel={regionLabel}
        coordinates={center}
        weather={weather}
        vision={vision}
        infra={infra}
        plan={plan}
        selectedLanguage={selectedLanguage}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`no-print fixed right-4 bottom-20 z-[1100] flex max-w-sm items-start gap-3 rounded-lg border px-4 py-3 shadow-2xl backdrop-blur-md ${
            toast.kind === 'success'
              ? 'border-emerald-500/50 bg-emerald-950/95 text-emerald-100'
              : toast.kind === 'error'
                ? 'border-red-500/50 bg-red-950/95 text-red-100'
                : 'border-sky-500/50 bg-slate-900/95 text-slate-100'
          }`}
        >
          {toast.kind === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold">{toast.title}</p>
            <p className="mt-0.5 text-[11px] opacity-90">{toast.detail}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
