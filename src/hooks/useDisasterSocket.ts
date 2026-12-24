import { useCallback, useEffect, useState } from 'react';
import type {
  ActiveIncident,
  BroadcastAlert,
  DashboardEvent,
  HazardLevel,
} from '../types/flood';

export type SocketStatus = 'connecting' | 'connected' | 'offline';

interface UseDisasterSocketReturn {
  status: SocketStatus;
  clientId: string;
  operatorCount: number;
  incidents: ActiveIncident[];
  alerts: BroadcastAlert[];
  events: DashboardEvent[];
  geminiConfigured: boolean;
  telegramConfigured: boolean;
  reportIncident: (incident: Omit<ActiveIncident, 'updatedAt' | 'hazardLevel'>) => void;
  sendAgentProgress: (location: string, summary: string) => void;
  recordAlertLocally: (alert: BroadcastAlert) => void;
}

const DEFAULT_INCIDENTS: ActiveIncident[] = [
  {
    id: 'gujarat-surat',
    location: 'Surat, Gujarat',
    region: 'Tapi River Basin',
    coordinates: { lat: 21.1702, lng: 72.8311 },
    severityScore: 8,
    hazardLevel: 'Severe',
    rain24hMm: 142.5,
    riverDischargeM3s: 1680,
    estimatedAffectedPop: 48500,
    updatedAt: new Date().toISOString(),
    source: 'fallback',
  },
  {
    id: 'assam-guwahati',
    location: 'Guwahati, Assam',
    region: 'Brahmaputra Valley',
    coordinates: { lat: 26.1445, lng: 91.7362 },
    severityScore: 9,
    hazardLevel: 'Critical',
    rain24hMm: 168.0,
    riverDischargeM3s: 3420,
    estimatedAffectedPop: 72400,
    updatedAt: new Date().toISOString(),
    source: 'fallback',
  },
  {
    id: 'kerala-wayanad',
    location: 'Wayanad, Kerala',
    region: 'Western Ghats / Meppadi',
    coordinates: { lat: 11.6854, lng: 76.132 },
    severityScore: 8,
    hazardLevel: 'Severe',
    rain24hMm: 194.2,
    riverDischargeM3s: 690,
    estimatedAffectedPop: 19200,
    updatedAt: new Date().toISOString(),
    source: 'fallback',
  },
];

const INITIAL_EVENTS: DashboardEvent[] = [
  {
    id: 'evt-init-local',
    type: 'system',
    timestamp: new Date().toISOString(),
    location: 'Command Hub',
    summary: 'Regional satellite watch initialized for 3 active flood basins.',
  },
];

function deriveHazardLevel(score: number): HazardLevel {
  if (score >= 9) return 'Critical';
  if (score >= 7) return 'Severe';
  if (score >= 5) return 'High';
  if (score >= 3) return 'Moderate';
  return 'Low';
}

export function useDisasterSocket(): UseDisasterSocketReturn {
  const [status, setStatus] = useState<SocketStatus>('connected');
  const [operatorCount, setOperatorCount] = useState<number>(1);
  const [incidents, setIncidents] = useState<ActiveIncident[]>(DEFAULT_INCIDENTS);
  const [alerts, setAlerts] = useState<BroadcastAlert[]>([]);
  const [events, setEvents] = useState<DashboardEvent[]>(INITIAL_EVENTS);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [telegramConfigured, setTelegramConfigured] = useState<boolean>(false);

  const mergeIncident = useCallback((inc: ActiveIncident) => {
    setIncidents((prev) => {
      const idx = prev.findIndex((p) => p.id === inc.id);
      if (idx === -1) return [inc, ...prev];
      const next = [...prev];
      next[idx] = inc;
      return next;
    });
  }, []);

  const mergeAlert = useCallback((alert: BroadcastAlert) => {
    setAlerts((prev) => {
      if (prev.some((a) => a.id === alert.id)) return prev;
      return [alert, ...prev].slice(0, 50);
    });
  }, []);

  const mergeEvent = useCallback((event: DashboardEvent) => {
    setEvents((prev) => {
      if (prev.some((e) => e.id === event.id)) return prev;
      return [event, ...prev].slice(0, 80);
    });
  }, []);

  // Check optional HTTP hub capability flags (zero WebSocket usage)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    fetch('/api/status', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') || '';
        return ct.includes('application/json') ? res.json() : null;
      })
      .then(
        (
          data: {
            geminiConfigured?: boolean;
            telegramConfigured?: boolean;
          } | null
        ) => {
          if (cancelled) return;
          if (data) {
            setGeminiConfigured(Boolean(data.geminiConfigured));
            setTelegramConfigured(Boolean(data.telegramConfigured));
          }
          setStatus('connected');
          setOperatorCount(1);
        }
      )
      .catch(() => {
        if (cancelled) return;
        setStatus('offline');
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const reportIncident = useCallback(
    (payload: Omit<ActiveIncident, 'updatedAt' | 'hazardLevel'>) => {
      const incident: ActiveIncident = {
        ...payload,
        hazardLevel: deriveHazardLevel(payload.severityScore),
        updatedAt: new Date().toISOString(),
      };
      mergeIncident(incident);
      mergeEvent({
        id: `evt-inc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'assessment',
        timestamp: new Date().toISOString(),
        location: incident.location,
        summary: `Updated risk assessment: ${incident.hazardLevel} (${incident.severityScore.toFixed(1)}/10) · ${incident.rain24hMm.toFixed(1)} mm rain`,
      });
    },
    [mergeEvent, mergeIncident]
  );

  const sendAgentProgress = useCallback(
    (location: string, summary: string) => {
      mergeEvent({
        id: `evt-ag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'agent',
        timestamp: new Date().toISOString(),
        location,
        summary,
      });
    },
    [mergeEvent]
  );

  const recordAlertLocally = useCallback(
    (alert: BroadcastAlert) => {
      mergeAlert(alert);
      mergeEvent({
        id: `evt-al-${alert.id}`,
        type: 'alert',
        timestamp: alert.dispatchedAt,
        location: alert.location,
        summary: `${deriveHazardLevel(alert.severity)} (${alert.severity.toFixed(1)}/10) ${alert.language.toUpperCase()} alert dispatched.`,
      });
    },
    [mergeAlert, mergeEvent]
  );

  return {
    status,
    clientId: 'local',
    operatorCount,
    incidents,
    alerts,
    events,
    geminiConfigured,
    telegramConfigured,
    reportIncident,
    sendAgentProgress,
    recordAlertLocally,
  };
}
