import React, { useRef, useState } from 'react';
import { Upload, RefreshCw, ImageIcon, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { VisionAnalysis } from '../types/flood';

interface VisionUploadPanelProps {
  imageUrl: string;
  imageLabel: string;
  analysis: VisionAnalysis | null;
  isAnalyzing: boolean;
  onImageSelect: (fileUrl: string, fileName: string) => void;
  onReanalyze: () => void;
}

export const VisionUploadPanel: React.FC<VisionUploadPanelProps> = ({
  imageUrl,
  imageLabel,
  analysis,
  isAnalyzing,
  onImageSelect,
  onReanalyze,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImgFailed(false);
        onImageSelect(reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const hazardTone =
    analysis?.hazardLevel === 'Critical'
      ? 'text-red-400'
      : analysis?.hazardLevel === 'Severe'
        ? 'text-orange-400'
        : analysis?.hazardLevel === 'High'
          ? 'text-amber-400'
          : 'text-emerald-400';

  const depthBarPct = analysis
    ? Math.min(100, Math.max(12, Math.round((analysis.estimatedDepthCm.max / 200) * 100)))
    : 0;

  return (
    <div className="flex flex-col gap-4">
      {/* Image preview with zero-broken-image fallback */}
      <div
        className={`relative overflow-hidden rounded-lg border transition-colors ${
          isDragging ? 'border-sky-400 bg-sky-500/10' : 'border-[#1f2b3e] bg-[#0e141f]'
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFile(e.dataTransfer.files?.[0]);
        }}
      >
        <div className="relative aspect-[16/9] w-full bg-[#080c12]">
          {imageUrl && !imgFailed ? (
            <img
              src={imageUrl}
              alt={imageLabel}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#0f1724] via-[#131d2e] to-[#0a1019] px-4 text-center">
              <ImageIcon className="h-8 w-8 text-slate-500" />
              <span className="text-xs font-medium text-slate-300">{imageLabel || 'No flood photo selected'}</span>
              <span className="text-[11px] text-slate-500">Drop a drone or ground-level flood photo here</span>
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-3">
            <p className="truncate text-xs font-medium text-slate-100">{imageLabel}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1f2b3e] px-3 py-2.5">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label="Upload flood photo for vision analysis"
            className="hidden"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2c3b54] bg-[#141c2b] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1a2538] hover:text-white cursor-pointer whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5 text-sky-400" />
            Upload Drone / Ground Photo
          </button>
          <button
            type="button"
            onClick={onReanalyze}
            disabled={isAnalyzing || !imageUrl}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-500/20 px-3 py-1.5 text-xs font-medium text-sky-300 ring-1 ring-sky-400/40 transition-colors hover:bg-sky-500/30 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isAnalyzing ? 'animate-spin' : ''}`} />
            {isAnalyzing ? 'Analyzing…' : 'Analyze Photo'}
          </button>
        </div>
      </div>

      {/* Multimodal Vision Analysis Output */}
      {analysis ? (
        <div className="flex flex-col gap-3 rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-xs text-slate-400">Estimated Water Depth</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-slate-100">
                {analysis.estimatedDepthLabel}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-slate-400">Visual Hazard</p>
              <p className={`mt-0.5 text-base font-semibold ${hazardTone}`}>
                {analysis.hazardLevel} · <span className="font-mono text-xs tabular-nums">{analysis.confidencePct}%</span>
              </p>
            </div>
          </div>

          {/* Water depth gauge */}
          <div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#1a2538]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  analysis.estimatedDepthCm.max >= 120
                    ? 'bg-red-500'
                    : analysis.estimatedDepthCm.max >= 75
                      ? 'bg-orange-500'
                      : 'bg-amber-400'
                }`}
                style={{ width: `${depthBarPct}%` }}
              />
            </div>
            <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
              <span>0 m</span>
              <span>0.5 m (wheel)</span>
              <span>1.0 m (waist)</span>
              <span>2.0+ m</span>
            </div>
          </div>

          {/* Detection checklist (clean unboxed text) */}
          <div className="grid grid-cols-3 gap-2 border-y border-[#1f2b3e] py-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              {analysis.submergedRoads ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              )}
              <span className="text-slate-300 truncate">
                Roads {analysis.submergedRoads ? 'submerged' : 'clear'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {analysis.submergedVehicles ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-orange-400" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              )}
              <span className="text-slate-300 truncate">
                Vehicles {analysis.submergedVehicles ? 'in water' : 'clear'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {analysis.debrisOrLandslide ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              )}
              <span className="text-slate-300 truncate">
                {analysis.debrisOrLandslide ? 'Slide debris' : 'No slides'}
              </span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-300">{analysis.summary}</p>

          <ul className="space-y-1 text-xs text-slate-400">
            {analysis.detectedFeatures.map((feat, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-sky-400" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>

          <p className="border-t border-[#1f2b3e] pt-2 font-mono text-[10px] text-slate-500">
            {analysis.source === 'live-gemini' ? 'Live Gemini Vision' : 'Estimated Fallback'} · {analysis.sourceNote}
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-[#1f2b3e] bg-[#0e141f] p-4 text-xs text-slate-400">
          Upload a ground-level or drone flood photo, or run any preset scenario to trigger multimodal depth and hazard analysis.
        </div>
      )}
    </div>
  );
};
