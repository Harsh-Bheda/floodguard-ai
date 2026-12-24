import React, { useEffect, useState } from 'react';
import { Send, X, AlertTriangle, Loader2 } from 'lucide-react';
import type { AlertLanguage, HazardLevel } from '../types/flood';

interface BroadcastModalProps {
  open: boolean;
  location: string;
  severity: number;
  hazardLevel: HazardLevel;
  selectedLanguage: AlertLanguage;
  alerts: Record<AlertLanguage, string>;
  telegramConfigured: boolean;
  isSending: boolean;
  onLanguageChange: (lang: AlertLanguage) => void;
  onConfirm: (message: string, language: AlertLanguage) => void;
  onClose: () => void;
}

const LANGUAGE_LABELS: Array<{ id: AlertLanguage; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'हिन्दी (Hindi)' },
  { id: 'gu', label: 'ગુજરાતી (Gujarati)' },
];

export const BroadcastModal: React.FC<BroadcastModalProps> = ({
  open,
  location,
  severity,
  hazardLevel,
  selectedLanguage,
  alerts,
  telegramConfigured,
  isSending,
  onLanguageChange,
  onConfirm,
  onClose,
}) => {
  const [draftMessage, setDraftMessage] = useState(alerts[selectedLanguage]);

  useEffect(() => {
    setDraftMessage(alerts[selectedLanguage]);
  }, [alerts, selectedLanguage, open]);

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-[1000] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="broadcast-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-[#2c3b54] bg-[#0e141f] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#1f2b3e] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-amber-500/15 p-2 text-amber-400">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h2 id="broadcast-modal-title" className="text-base font-semibold text-slate-100">
                Approve & Broadcast Emergency Alert
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Human-in-the-loop review before sending via <span className="font-mono text-slate-300">/api/telegram</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close broadcast confirmation dialog"
            className="rounded-md p-1 text-slate-400 hover:bg-[#1a2538] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
            <span>
              Sector: <strong className="font-semibold text-white">{location}</strong>
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              Severity:{' '}
              <strong
                className={`font-mono tabular-nums ${
                  severity >= 8 ? 'text-red-400' : severity >= 6 ? 'text-amber-400' : 'text-sky-400'
                }`}
              >
                {severity.toFixed(1)}/10 ({hazardLevel})
              </strong>
            </span>
          </div>

          {/* Language selector */}
          <div className="flex items-center gap-1 rounded-lg border border-[#1f2b3e] bg-[#080c12] p-1">
            {LANGUAGE_LABELS.map((lang) => {
              const active = selectedLanguage === lang.id;
              return (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => onLanguageChange(lang.id)}
                  className={`flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1a2538] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lang.label}
                </button>
              );
            })}
          </div>

          <div>
            <label htmlFor="broadcast-message-draft" className="mb-1.5 block text-xs font-medium text-slate-300">
              Verified Alert Message
            </label>
            <textarea
              id="broadcast-message-draft"
              rows={5}
              value={draftMessage}
              onChange={(e) => setDraftMessage(e.target.value)}
              className="w-full rounded-lg border border-[#2c3b54] bg-[#080c12] p-3 text-sm leading-relaxed text-slate-100 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <p className="text-[11px] leading-relaxed text-slate-400">
            {telegramConfigured
              ? 'Live Telegram Bot credentials detected on the server. Confirming will dispatch this message to Telegram and sync it to all connected command dashboards.'
              : 'Preview mode: Telegram bot credentials are not configured on the server. Confirming will broadcast this alert live to all connected WebSocket dashboards and log it in the dispatch feed.'}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#1f2b3e] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSending}
            className="rounded-lg border border-[#2c3b54] px-4 py-2 text-xs font-medium text-slate-300 hover:bg-[#1a2538] hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSending || !draftMessage.trim()}
            onClick={() => onConfirm(draftMessage.trim(), selectedLanguage)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            {isSending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {isSending ? 'Dispatching…' : 'Confirm & Dispatch'}
          </button>
        </div>
      </div>
    </div>
  );
};
