import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveIncident,
  BroadcastAlert,
  DashboardEvent,
  ServerStateSnapshot,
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

export function useDisasterSocket(): UseDisasterSocketReturn {
  const [status, setStatus] = useState<SocketStatus>('connecting');
  const [clientId, setClientId] = useState<string>('local');
  const [operatorCount, setOperatorCount] = useState<number>(1);
  const [incidents, setIncidents] = useState<ActiveIncident[]>(DEFAULT_INCIDENTS);
  const [alerts, setAlerts] = useState<BroadcastAlert[]>([]);
  const [events, setEvents] = useState<DashboardEvent[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [telegramConfigured, setTelegramConfigured] = useState<boolean>(false);

  const socketRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);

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

  useEffect(() => {
    unmountedRef.current = false;

    const connect = () => {
      if (unmountedRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;

      try {
        setStatus((prev) => (prev === 'connected' ? 'connected' : 'connecting'));
        const ws = new WebSocket(wsUrl);
        socketRef.current = ws;

        ws.onopen = () => {
          if (unmountedRef.current) {
            ws.close();
            return;
          }
          retryAttemptRef.current = 0;
          setStatus('connected');
        };

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(String(evt.data)) as
              | ({ type: 'state:init' } & ServerStateSnapshot)
              | { type: 'presence:update'; operatorCount: number }
              | { type: 'incident:updated'; incident: ActiveIncident }
              | { type: 'alert:dispatched'; alert: BroadcastAlert }
              | { type: 'event:appended'; event: DashboardEvent }
              | { type: 'pong'; ts: number };

            switch (msg.type) {
              case 'state:init':
                setClientId(msg.clientId);
                setOperatorCount(msg.operatorCount);
                if (Array.isArray(msg.incidents) && msg.incidents.length > 0) {
                  setIncidents(msg.incidents);
                }
                if (Array.isArray(msg.alerts)) setAlerts(msg.alerts);
                if (Array.isArray(msg.events)) setEvents(msg.events);
                setGeminiConfigured(Boolean(msg.geminiConfigured));
                setTelegramConfigured(Boolean(msg.telegramConfigured));
                break;
              case 'presence:update':
                if (typeof msg.operatorCount === 'number') {
                  setOperatorCount(msg.operatorCount);
                }
                break;
              case 'incident:updated':
                mergeIncident(msg.incident);
                break;
              case 'alert:dispatched':
                mergeAlert(msg.alert);
                break;
              case 'event:appended':
                mergeEvent(msg.event);
                break;
              default:
                break;
            }
          } catch {
            // Ignore malformed socket message
          }
        };

        ws.onerror = () => {
          // Handled cleanly in onclose
        };

        ws.onclose = () => {
          socketRef.current = null;
          if (unmountedRef.current) return;
          setStatus('offline');
          const delay = Math.min(15000, 1500 * Math.pow(1.6, retryAttemptRef.current));
          retryAttemptRef.current += 1;
          retryTimerRef.current = window.setTimeout(connect, delay);
        };
      } catch {
        setStatus('offline');
      }
    };

    connect();

    // Heartbeat keep-alive
    const pingTimer = window.setInterval(() => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25000);

    return () => {
      unmountedRef.current = true;
      window.clearInterval(pingTimer);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [mergeAlert, mergeEvent, mergeIncident]);

  const reportIncident = useCallback(
    (payload: Omit<ActiveIncident, 'updatedAt' | 'hazardLevel'>) => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(JSON.stringify({ type: 'incident:report', payload }));
      }
    },
    []
  );

  const sendAgentProgress = useCallback((location: string, summary: string) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(
        JSON.stringify({ type: 'agent:progress', payload: { location, summary } })
      );
    }
  }, []);

  const recordAlertLocally = useCallback(
    (alert: BroadcastAlert) => {
      mergeAlert(alert);
    },
    [mergeAlert]
  );

  return {
    status,
    clientId,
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
