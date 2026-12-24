import React from 'react';
import type {
  AlertLanguage,
  Coordinates,
  EmergencyPlan,
  InfrastructureAssessment,
  VisionAnalysis,
  WeatherTelemetry,
} from '../types/flood';

interface PrintReportProps {
  locationLabel: string;
  regionLabel: string;
  coordinates: Coordinates;
  weather: WeatherTelemetry | null;
  vision: VisionAnalysis | null;
  infra: InfrastructureAssessment | null;
  plan: EmergencyPlan | null;
  selectedLanguage: AlertLanguage;
}

export const PrintReport: React.FC<PrintReportProps> = ({
  locationLabel,
  regionLabel,
  coordinates,
  weather,
  vision,
  infra,
  plan,
  selectedLanguage,
}) => {
  return (
    <div className="print-only bg-white p-6 text-slate-900">
      <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">FloodGuard AI — Situation Report</h1>
          <p className="mt-1 text-sm text-slate-600">
            Multimodal Satellite Flood Assessment & Emergency Response Brief
          </p>
        </div>
        <div className="text-right font-mono text-xs text-slate-600">
          <div>Generated: {new Date().toLocaleString()}</div>
          <div>
            Coords: {coordinates.lat.toFixed(4)}° N, {coordinates.lng.toFixed(4)}° E
          </div>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-4 gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="text-xs text-slate-500">Target Sector</div>
          <div className="mt-0.5 text-sm font-semibold">{locationLabel}</div>
          <div className="text-xs text-slate-500">{regionLabel}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Severity Score</div>
          <div className="mt-0.5 font-mono text-lg font-bold">
            {plan ? `${plan.severityScore.toFixed(1)} / 10` : 'Pending'}
          </div>
          <div className="text-xs text-slate-600">{plan?.severityLabel ?? '—'}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">24h Rain / River Flow</div>
          <div className="mt-0.5 font-mono text-sm font-semibold">
            {weather ? `${weather.rain24hMm.toFixed(1)} mm` : '—'}
          </div>
          <div className="font-mono text-xs text-slate-600">
            {weather ? `${weather.riverDischargeM3s} m³/s (${weather.dischargeRatio}×)` : '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Est. Affected Pop.</div>
          <div className="mt-0.5 font-mono text-lg font-bold">
            {infra ? infra.estimatedAffectedPop.toLocaleString() : '—'}
          </div>
          <div className="text-xs text-slate-600">
            {infra ? `${infra.estimatedAreaKm2} km² watch area` : '—'}
          </div>
        </div>
      </div>

      {vision && (
        <section className="mt-5 border-b border-slate-200 pb-4">
          <h2 className="text-sm font-bold text-slate-900">Multimodal Vision Assessment</h2>
          <p className="mt-1 text-xs text-slate-600">
            Estimated Depth: <strong>{vision.estimatedDepthLabel}</strong> · Hazard:{' '}
            <strong>{vision.hazardLevel}</strong> · Roads submerged:{' '}
            {vision.submergedRoads ? 'Yes' : 'No'} · Vehicles impacted:{' '}
            {vision.submergedVehicles ? 'Yes' : 'No'}
          </p>
          <p className="mt-2 text-sm leading-relaxed">{vision.summary}</p>
        </section>
      )}

      {infra && (
        <section className="mt-5 border-b border-slate-200 pb-4">
          <h2 className="text-sm font-bold text-slate-900">
            Infrastructure Exposure (5 km Radius)
          </h2>
          <table className="mt-2 w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 text-slate-600">
                <th className="py-1.5 pr-3">Facility / Corridor</th>
                <th className="py-1.5 pr-3">Type</th>
                <th className="py-1.5 pr-3">Distance</th>
                <th className="py-1.5">Exposure</th>
              </tr>
            </thead>
            <tbody>
              {infra.items.slice(0, 12).map((item) => (
                <tr key={item.id} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3 font-medium">{item.name}</td>
                  <td className="py-1.5 pr-3 capitalize">{item.category}</td>
                  <td className="py-1.5 pr-3 font-mono">{item.distanceKm.toFixed(2)} km</td>
                  <td className="py-1.5 font-medium">{item.exposure}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {plan && (
        <>
          <section className="mt-5 border-b border-slate-200 pb-4">
            <h2 className="text-sm font-bold text-slate-900">Prioritized Rescue Action Plan</h2>
            <ol className="mt-2 space-y-2 text-xs">
              {plan.priorityActions.map((a) => (
                <li key={a.order}>
                  <strong>
                    {a.order}. {a.title}
                  </strong>{' '}
                  ({a.unit} · {a.timeframe}): {a.detail}
                </li>
              ))}
            </ol>
            <h3 className="mt-3 text-xs font-bold text-slate-800">Safest Evacuation Directions</h3>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {plan.evacuationDirections.map((dir, i) => (
                <li key={i}>{dir}</li>
              ))}
            </ul>
          </section>

          <section className="mt-5">
            <h2 className="text-sm font-bold text-slate-900">
              Emergency Public Advisory ({selectedLanguage.toUpperCase()})
            </h2>
            <p className="mt-2 rounded border border-slate-300 bg-slate-50 p-3 text-sm leading-relaxed">
              {plan.alerts[selectedLanguage]}
            </p>
          </section>
        </>
      )}
    </div>
  );
};
