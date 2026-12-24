import React, { useEffect, useRef } from 'react';
import { CheckCircle2, AlertTriangle, Loader2, Circle, XCircle } from 'lucide-react';
import type { AgentLogEntry, AgentStepState } from '../types/flood';

interface AgentTerminalProps {
  agents: AgentStepState[];
  logs: AgentLogEntry[];
}

function StatusGlyph({ status }: { status: AgentStepState['status'] }) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-4 w-4 animate-spin text-sky-400 shrink-0" />;
    case 'completed':
      return <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />;
    case 'warning':
      return <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />;
    case 'error':
      return <XCircle className="h-4 w-4 text-red-400 shrink-0" />;
    default:
      return <Circle className="h-4 w-4 text-slate-600 shrink-0" />;
  }
}

export const AgentTerminal: React.FC<AgentTerminalProps> = ({ agents, logs }) => {
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [logs.length]);

  return (
    <div className="flex flex-col gap-4">
      {/* Sequential 4-agent execution steps */}
      <div className="divide-y divide-[#1f2b3e] rounded-lg border border-[#1f2b3e] bg-[#0e141f]">
        {agents.map((agent) => {
          const statusText =
            agent.status === 'running'
              ? 'Running'
              : agent.status === 'completed'
                ? 'Done'
                : agent.status === 'warning'
                  ? 'Fallback'
                  : agent.status === 'error'
                    ? 'Error'
                    : 'Pending';

          const statusColor =
            agent.status === 'running'
              ? 'text-sky-400'
              : agent.status === 'completed'
                ? 'text-emerald-400'
                : agent.status === 'warning'
                  ? 'text-amber-400'
                  : agent.status === 'error'
                    ? 'text-red-400'
                    : 'text-slate-500';

          return (
            <div
              key={agent.id}
              className="flex items-start gap-3 px-3.5 py-3 transition-colors"
            >
              <div className="mt-0.5">
                <StatusGlyph status={agent.status} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      0{agent.index}
                    </span>
                    <h4 className="text-sm font-semibold text-slate-100 truncate">
                      {agent.name}
                    </h4>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums shrink-0">
                    {agent.durationMs !== undefined && (
                      <span className="text-slate-500">{agent.durationMs}ms</span>
                    )}
                    <span className={statusColor}>{statusText}</span>
                  </div>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                  {agent.summary}
                </p>
                {agent.sourceLabel && (
                  <p className="mt-1 font-mono text-[10px] text-slate-500">
                    Source: {agent.sourceLabel}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Agent Execution Log Terminal */}
      <div className="overflow-hidden rounded-lg border border-[#1f2b3e] bg-[#080c12]">
        <div className="flex items-center justify-between border-b border-[#1f2b3e] bg-[#0e141f] px-3 py-2">
          <span className="text-xs font-medium text-slate-300">Agent Terminal</span>
          <span className="font-mono text-[11px] tabular-nums text-slate-500">
            {logs.length} entries
          </span>
        </div>
        <div
          className="max-h-[210px] overflow-y-auto p-3 font-mono text-[11px] leading-relaxed"
          aria-live="polite"
          aria-label="Live agent execution log"
        >
          {logs.length === 0 ? (
            <p className="text-slate-500">
              Select a preset scenario, search a city, or click on the map to start the 4-agent flood assessment.
            </p>
          ) : (
            logs.map((entry) => {
              const color =
                entry.level === 'success'
                  ? 'text-emerald-400'
                  : entry.level === 'warn'
                    ? 'text-amber-400'
                    : entry.level === 'error'
                      ? 'text-red-400'
                      : 'text-sky-300';
              return (
                <div key={entry.id} className="flex gap-2.5 py-0.5">
                  <span className="shrink-0 tabular-nums text-slate-600">{entry.timestamp}</span>
                  <span className={`shrink-0 min-w-[88px] ${color}`}>[{entry.agentId}]</span>
                  <span className="text-slate-300 break-words">{entry.message}</span>
                </div>
              );
            })
          )}
          <div ref={logEndRef} />
        </div>
      </div>
    </div>
  );
};
