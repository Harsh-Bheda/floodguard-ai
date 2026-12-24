import React from 'react';
import type { WeatherTelemetry } from '../types/flood';

interface TelemetryChartsProps {
  weather: WeatherTelemetry;
}

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({ weather }) => {
  const rainMax = Math.max(5, ...weather.hourlyRain.map((h) => h.mm));
  const dischargeMax = Math.max(
    weather.riverDischargeMeanM3s * 1.4,
    ...weather.dailyDischarge.map((d) => d.m3s),
    10
  );

  // Build SVG polyline points for discharge curve
  const width = 320;
  const height = 74;
  const padX = 8;
  const padY = 8;
  const points = weather.dailyDischarge.map((d, idx) => {
    const x =
      padX +
      (weather.dailyDischarge.length > 1
        ? (idx / (weather.dailyDischarge.length - 1)) * (width - padX * 2)
        : 0);
    const y = height - padY - (d.m3s / dischargeMax) * (height - padY * 2);
    return { x, y, ...d };
  });
  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${height - padY} L ${points[0].x.toFixed(1)} ${height - padY} Z`
      : '';

  const meanY = Math.max(
    padY,
    Math.min(height - padY, height - padY - (weather.riverDischargeMeanM3s / dischargeMax) * (height - padY * 2))
  );

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {/* Hourly Rainfall Bars */}
      <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-3">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-slate-300">24h Rainfall Profile</span>
          <span className="font-mono text-xs tabular-nums text-sky-400">
            {weather.rain24hMm.toFixed(1)} mm
          </span>
        </div>
        <div className="flex h-[74px] items-end gap-[3px]" role="img" aria-label="24-hour rainfall bar chart">
          {weather.hourlyRain.map((h, idx) => {
            const pct = Math.max(4, Math.round((h.mm / rainMax) * 100));
            return (
              <div
                key={`${h.time}-${idx}`}
                title={`${h.time}: ${h.mm} mm`}
                className="flex-1 rounded-t-[2px] bg-sky-500/75 transition-opacity hover:bg-sky-400"
                style={{ height: `${pct}%` }}
              />
            );
          })}
        </div>
        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-500">
          <span>{weather.hourlyRain[0]?.time ?? '00:00'}</span>
          <span>Peak {rainMax.toFixed(1)} mm/h</span>
          <span>{weather.hourlyRain[weather.hourlyRain.length - 1]?.time ?? '23:00'}</span>
        </div>
      </div>

      {/* River Discharge Forecast Curve */}
      <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-3">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-slate-300">River Discharge (7-day)</span>
          <span
            className={`font-mono text-xs tabular-nums ${
              weather.dischargeRatio >= 1.6
                ? 'text-red-400'
                : weather.dischargeRatio >= 1.15
                  ? 'text-amber-400'
                  : 'text-emerald-400'
            }`}
          >
            {weather.dischargeRatio.toFixed(2)}× mean
          </span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="h-[74px] w-full overflow-visible" role="img" aria-label="7-day river discharge curve">
          {/* Baseline mean threshold */}
          <line
            x1={padX}
            y1={meanY}
            x2={width - padX}
            y2={meanY}
            stroke="#475569"
            strokeDasharray="4 3"
            strokeWidth="1"
          />
          {areaPath && (
            <path d={areaPath} fill="rgba(245, 158, 11, 0.14)" />
          )}
          {linePath && (
            <path d={linePath} fill="none" stroke="#f59e0b" strokeWidth="2" strokeLinejoin="round" />
          )}
          {points.map((pt) => (
            <circle key={pt.date} cx={pt.x} cy={pt.y} r="2.8" fill="#fbbf24">
              <title>{`${pt.date}: ${pt.m3s} m³/s`}</title>
            </circle>
          ))}
        </svg>
        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-500">
          <span>{weather.dailyDischarge[0]?.date ?? 'D-3'}</span>
          <span>Mean {Math.round(weather.riverDischargeMeanM3s)} m³/s</span>
          <span>{weather.dailyDischarge[weather.dailyDischarge.length - 1]?.date ?? 'D+3'}</span>
        </div>
      </div>
    </div>
  );
};
