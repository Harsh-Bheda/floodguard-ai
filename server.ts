import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import type {
  ActiveIncident,
  AlertLanguage,
  BroadcastAlert,
  DashboardEvent,
  HazardLevel,
} from './src/types/flood';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Initialize server-side Gemini client only if API key is configured.
// Never expose GEMINI_API_KEY to the browser.
const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
const telegramChatId = process.env.TELEGRAM_CHAT_ID?.trim() || '';
const telegramConfigured = Boolean(telegramBotToken && telegramChatId);

// Authoritative in-memory server state for connected disaster monitoring dashboards
const incidents = new Map<string, ActiveIncident>([
  [
    'gujarat-surat',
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
      updatedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
      source: 'fallback',
    },
  ],
  [
    'assam-guwahati',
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
      updatedAt: new Date(Date.now() - 34 * 60_000).toISOString(),
      source: 'fallback',
    },
  ],
  [
    'kerala-wayanad',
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
      updatedAt: new Date(Date.now() - 52 * 60_000).toISOString(),
      source: 'fallback',
    },
  ],
]);

const broadcastAlerts: BroadcastAlert[] = [];
const dashboardEvents: DashboardEvent[] = [
  {
    id: 'evt-init-1',
    type: 'system',
    timestamp: new Date(Date.now() - 5 * 60_000).toISOString(),
    location: 'Command Hub',
    summary: 'Regional satellite watch initialized for 3 active flood basins.',
  },
];

const MAX_ALERTS = 50;
const MAX_EVENTS = 80;
const ALLOWED_LANGUAGES = new Set<AlertLanguage>(['en', 'hi', 'gu']);
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

interface ConnectedClient {
  id: string;
  socket: WebSocket;
}

const clients = new Map<string, ConnectedClient>();

function broadcastJson(payload: unknown): void {
  const encoded = JSON.stringify(payload);
  for (const client of clients.values()) {
    if (client.socket.readyState === WebSocket.OPEN) {
      client.socket.send(encoded);
    }
  }
}

function appendEvent(event: Omit<DashboardEvent, 'id' | 'timestamp'>): DashboardEvent {
  const entry: DashboardEvent = {
    id: `evt-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...event,
  };
  if (!dashboardEvents.some((e) => e.id === entry.id)) {
    dashboardEvents.unshift(entry);
    if (dashboardEvents.length > MAX_EVENTS) {
      dashboardEvents.length = MAX_EVENTS;
    }
  }
  broadcastJson({ type: 'event:appended', event: entry });
  return entry;
}

function deriveHazardLevel(score: number): HazardLevel {
  if (score >= 9) return 'Critical';
  if (score >= 7) return 'Severe';
  if (score >= 5) return 'High';
  if (score >= 3) return 'Moderate';
  return 'Low';
}

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeCoordinates(raw: unknown): { lat: number; lng: number } | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { lat?: unknown; lng?: unknown };
  const lat = Number(candidate.lat);
  const lng = Number(candidate.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
  return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
}

type InteractionContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string };

interface GeminiRequestPart {
  text?: unknown;
  inlineData?: {
    mimeType?: unknown;
    data?: unknown;
  };
}

interface GeminiRequestContent {
  role?: unknown;
  parts?: GeminiRequestPart[];
}

function convertContentsToInteractionInput(
  contents: GeminiRequestContent[]
): InteractionContentPart[] {
  const output: InteractionContentPart[] = [];
  for (const block of contents) {
    if (!block || !Array.isArray(block.parts)) continue;
    for (const part of block.parts) {
      if (!part || typeof part !== 'object') continue;
      if (typeof part.text === 'string' && part.text.trim()) {
        output.push({ type: 'text', text: part.text.slice(0, 24000) });
      } else if (part.inlineData && typeof part.inlineData === 'object') {
        const mime = typeof part.inlineData.mimeType === 'string' ? part.inlineData.mimeType : '';
        const data = typeof part.inlineData.data === 'string' ? part.inlineData.data : '';
        if (ALLOWED_IMAGE_MIMES.has(mime) && data.length > 0 && data.length <= 12_000_000) {
          output.push({ type: 'image', mime_type: mime, data });
        }
      }
    }
  }
  return output;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));

// Lightweight security headers without breaking iframe/Leaflet tiles
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Operational status endpoint (no secrets exposed)
app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    operatorCount: clients.size,
    incidentCount: incidents.size,
    alertCount: broadcastAlerts.length,
    geminiConfigured: Boolean(ai),
    telegramConfigured,
  });
});

// POST /api/gemini — accepts standard { contents: [...] } generateContent payload
// and executes it server-side via @google/genai Interactions API (gemini-helium).
app.post('/api/gemini', async (req, res) => {
  const body = req.body as {
    contents?: unknown;
    systemInstruction?: { parts?: Array<{ text?: unknown }> } | string;
    generationConfig?: { responseMimeType?: string };
  };

  if (!Array.isArray(body?.contents) || body.contents.length === 0) {
    res.status(400).json({ error: 'Request body must include a non-empty contents array.' });
    return;
  }

  const inputParts = convertContentsToInteractionInput(body.contents as GeminiRequestContent[]);
  if (inputParts.length === 0) {
    res.status(400).json({ error: 'No valid text or image parts provided in contents.' });
    return;
  }

  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
      code: 'GEMINI_UNCONFIGURED',
    });
    return;
  }

  let systemInstruction: string | undefined;
  if (typeof body.systemInstruction === 'string') {
    systemInstruction = body.systemInstruction.slice(0, 4000);
  } else if (Array.isArray(body.systemInstruction?.parts)) {
    const joined = body.systemInstruction.parts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n')
      .slice(0, 4000);
    if (joined) systemInstruction = joined;
  }

  const wantsJson = body.generationConfig?.responseMimeType === 'application/json';

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: inputParts,
      ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      generation_config: { thinking_level: 'low' },
      ...(wantsJson
        ? { response_format: { type: 'text', mime_type: 'application/json' } }
        : {}),
      store: false,
    });

    const text = interaction.output_text ?? '';
    res.json({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text }],
          },
          finishReason: 'STOP',
        },
      ],
      modelVersion: 'gemini-helium',
      source: 'live-gemini',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Upstream Gemini request failed';
    const isRateLimit = /429|RESOURCE_EXHAUSTED|quota/i.test(message);
    const isAuth = /403|401|API_KEY_INVALID|PERMISSION_DENIED/i.test(message);
    const status = isRateLimit ? 429 : isAuth ? 403 : 502;
    res.status(status).json({
      error: isRateLimit
        ? 'Gemini API rate limit reached.'
        : isAuth
          ? 'Gemini API key rejected by upstream service.'
          : 'Gemini analysis service unavailable.',
      code: isRateLimit ? 'RATE_LIMITED' : isAuth ? 'AUTH_ERROR' : 'UPSTREAM_ERROR',
    });
  }
});

// POST /api/telegram — validates and dispatches Human-in-the-Loop emergency alerts
app.post('/api/telegram', async (req, res) => {
  const body = req.body as {
    location?: unknown;
    severity?: unknown;
    message?: unknown;
    language?: unknown;
    incidentId?: unknown;
    coordinates?: unknown;
  };

  const location = clampString(body?.location, 160);
  const message = clampString(body?.message, 2000);
  const severity = Number(body?.severity);
  const rawLang = typeof body?.language === 'string' ? (body.language as AlertLanguage) : 'en';
  const language: AlertLanguage = ALLOWED_LANGUAGES.has(rawLang) ? rawLang : 'en';
  const incidentId = clampString(body?.incidentId, 80) || 'custom-incident';
  const coordinates = sanitizeCoordinates(body?.coordinates);

  if (!location || !message || !Number.isFinite(severity) || severity < 1 || severity > 10) {
    res.status(400).json({
      ok: false,
      error: 'Invalid alert payload. Provide location, severity (1-10), and message.',
    });
    return;
  }

  const roundedSeverity = Math.round(severity * 10) / 10;
  const formattedText = `FLOODGUARD AI ALERT\nLocation: ${location}\nSeverity: ${roundedSeverity}/10 (${deriveHazardLevel(roundedSeverity)})\n\n${message}`;

  let mode: 'telegram-live' | 'preview-broadcast' = 'preview-broadcast';
  let messageId = `sim-${crypto.randomUUID().slice(0, 8)}`;
  let note = 'Alert broadcast to all live command dashboards (Telegram bot credentials not configured on server).';

  if (telegramConfigured) {
    try {
      const tgUrl = `https://api.telegram.org/bot${telegramBotToken}/sendMessage`;
      const tgRes = await fetch(tgUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: telegramChatId,
          text: formattedText,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(8000),
      });

      const tgData = (await tgRes.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: { message_id?: number };
        description?: string;
      };

      if (tgRes.ok && tgData.ok) {
        mode = 'telegram-live';
        messageId = String(tgData.result?.message_id ?? messageId);
        note = 'Alert dispatched to Telegram channel and synced across connected dashboards.';
      } else {
        note = 'Telegram API rejected delivery; alert logged and broadcast to live dashboards.';
      }
    } catch {
      note = 'Telegram API unreachable; alert logged and broadcast to live dashboards.';
    }
  }

  const alert: BroadcastAlert = {
    id: `alert-${crypto.randomUUID().slice(0, 10)}`,
    incidentId,
    location,
    severity: roundedSeverity,
    language,
    message,
    dispatchedAt: new Date().toISOString(),
    mode,
    messageId,
    coordinates,
  };

  if (!broadcastAlerts.some((item) => item.id === alert.id)) {
    broadcastAlerts.unshift(alert);
    if (broadcastAlerts.length > MAX_ALERTS) {
      broadcastAlerts.length = MAX_ALERTS;
    }
  }

  broadcastJson({ type: 'alert:dispatched', alert });
  appendEvent({
    type: 'alert',
    location,
    summary: `${deriveHazardLevel(roundedSeverity)} (${roundedSeverity}/10) ${language.toUpperCase()} alert broadcast.`,
  });

  res.json({
    ok: true,
    mode,
    messageId,
    alert,
    note,
  });
});

// JSON API 404 handler so mistyped /api/* calls never return HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

async function startServer() {
  const httpServer = http.createServer(app);

  // Real-time WebSocket hub on the same port (3000) at /ws
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (socket) => {
    const clientId = `op-${crypto.randomUUID().slice(0, 6)}`;
    clients.set(clientId, { id: clientId, socket });

    // Send authoritative state snapshot to newly joined dashboard
    socket.send(
      JSON.stringify({
        type: 'state:init',
        clientId,
        operatorCount: clients.size,
        incidents: Array.from(incidents.values()),
        alerts: broadcastAlerts,
        events: dashboardEvents,
        geminiConfigured: Boolean(ai),
        telegramConfigured,
      })
    );

    // Notify everyone of updated operator presence
    broadcastJson({
      type: 'presence:update',
      operatorCount: clients.size,
    });

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; payload?: Record<string, unknown> };
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }

        if (msg.type === 'incident:report' && msg.payload) {
          const p = msg.payload;
          const id = clampString(p.id, 80);
          const location = clampString(p.location, 160);
          const region = clampString(p.region, 120) || 'Active Watch';
          const coords = sanitizeCoordinates(p.coordinates);
          const severityScore = Math.max(1, Math.min(10, Number(p.severityScore) || 5));
          const rain24hMm = Math.max(0, Math.min(2000, Number(p.rain24hMm) || 0));
          const riverDischargeM3s = Math.max(0, Math.min(100000, Number(p.riverDischargeM3s) || 0));
          const estimatedAffectedPop = Math.max(0, Math.min(5_000_000, Math.round(Number(p.estimatedAffectedPop) || 0)));
          const source = p.source === 'live' ? 'live' : 'fallback';

          if (!id || !location || !coords) return;

          const incident: ActiveIncident = {
            id,
            location,
            region,
            coordinates: coords,
            severityScore: Math.round(severityScore * 10) / 10,
            hazardLevel: deriveHazardLevel(severityScore),
            rain24hMm: Math.round(rain24hMm * 10) / 10,
            riverDischargeM3s: Math.round(riverDischargeM3s),
            estimatedAffectedPop,
            updatedAt: new Date().toISOString(),
            source,
          };

          incidents.set(id, incident);
          broadcastJson({ type: 'incident:updated', incident });
          appendEvent({
            type: 'assessment',
            location,
            summary: `Updated risk assessment: ${incident.hazardLevel} (${incident.severityScore}/10) · ${incident.rain24hMm} mm rain`,
          });
          return;
        }

        if (msg.type === 'agent:progress' && msg.payload) {
          const location = clampString(msg.payload.location, 120);
          const summary = clampString(msg.payload.summary, 240);
          if (location && summary) {
            appendEvent({ type: 'agent', location, summary });
          }
        }
      } catch {
        // Ignore malformed WebSocket frames safely
      }
    });

    socket.on('close', () => {
      clients.delete(clientId);
      broadcastJson({
        type: 'presence:update',
        operatorCount: clients.size,
      });
    });

    socket.on('error', () => {
      clients.delete(clientId);
    });
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`FloodGuard AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
