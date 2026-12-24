import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Layers, Crosshair, RotateCcw } from 'lucide-react';
import type {
  ActiveIncident,
  Coordinates,
  InfrastructureItem,
  MapLayerId,
  RiskPolygon,
} from '../types/flood';

interface FloodMapProps {
  center: Coordinates;
  zoom: number;
  locationLabel: string;
  activeLayer: MapLayerId;
  onLayerChange: (layer: MapLayerId) => void;
  polygons: RiskPolygon[];
  infrastructure: InfrastructureItem[];
  incidents: ActiveIncident[];
  onMapClick: (coords: Coordinates) => void;
  onSelectIncident: (incident: ActiveIncident) => void;
  isAssessing: boolean;
}

const LAYER_OPTIONS: Array<{ id: MapLayerId; label: string; shortLabel: string }> = [
  {
    id: 'esri-satellite',
    label: 'Esri World Imagery (Satellite)',
    shortLabel: 'Satellite',
  },
  {
    id: 'nasa-modis',
    label: 'NASA MODIS Flood/Water Layer',
    shortLabel: 'MODIS Flood',
  },
  {
    id: 'osm',
    label: 'OpenStreetMap',
    shortLabel: 'Street Map',
  },
];

function createPinIcon(category: 'hospital' | 'shelter' | 'road' | 'target', exposure?: string) {
  let bg = '#38bdf8';
  let symbol = '●';
  let size = 22;

  if (category === 'hospital') {
    bg = exposure === 'Inside Severe Zone' || exposure === 'High Risk Zone' ? '#ef4444' : '#f43f5e';
    symbol = '+';
  } else if (category === 'shelter') {
    bg = '#10b981';
    symbol = 'H';
  } else if (category === 'road') {
    bg = '#f59e0b';
    symbol = '!';
  } else if (category === 'target') {
    bg = '#38bdf8';
    symbol = '⌖';
    size = 26;
  }

  return L.divIcon({
    className: '',
    html: `<div class="fg-marker-pin" style="width:${size}px;height:${size}px;background:${bg};color:#080c12;font-size:12px;font-weight:700;font-family:'IBM Plex Mono',monospace;">${symbol}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function escapeText(value: string): string {
  const div = document.createElement('div');
  div.textContent = value;
  return div.innerHTML;
}

export const FloodMap: React.FC<FloodMapProps> = ({
  center,
  zoom,
  locationLabel,
  activeLayer,
  onLayerChange,
  polygons,
  infrastructure,
  incidents,
  onMapClick,
  onSelectIncident,
  isAssessing,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const incidentsGroupRef = useRef<L.LayerGroup | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onSelectIncidentRef = useRef(onSelectIncident);
  const hasMountedViewRef = useRef(false);

  const safeMoveView = (
    map: L.Map,
    lat: number,
    lng: number,
    targetZoom: number,
    duration: number
  ) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(targetZoom)) {
      return;
    }
    const clampedZoom = Math.max(1, Math.min(18, Math.round(targetZoom)));
    const size = map.getSize();
    // Leaflet's flyTo divides by map viewport dimensions and throws Invalid LatLng (NaN, NaN)
    // if called while the container is hidden (0x0) or not yet laid out.
    if (!size || size.x <= 0 || size.y <= 0) {
      map.setView([lat, lng], clampedZoom, { animate: false });
      return;
    }
    map.stop();
    try {
      map.flyTo([lat, lng], clampedZoom, { duration });
    } catch {
      map.setView([lat, lng], clampedZoom, { animate: false });
    }
  };

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onSelectIncidentRef.current = onSelectIncident;
  }, [onSelectIncident]);

  // Mount Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: false,
      preferCanvas: true,
    });

    L.control.zoom({ position: 'topright' }).addTo(map);

    baseLayerGroupRef.current = L.layerGroup().addTo(map);
    overlayGroupRef.current = L.layerGroup().addTo(map);
    incidentsGroupRef.current = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClickRef.current({
        lat: Number(e.latlng.lat.toFixed(5)),
        lng: Number(e.latlng.lng.toFixed(5)),
      });
    });

    mapRef.current = map;

    // Ensure proper tile sizing after layout settles and when toggling mobile tabs
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 150);

    const observer =
      typeof ResizeObserver !== 'undefined' && containerRef.current
        ? new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect;
            if (rect && rect.width > 0 && rect.height > 0) {
              map.invalidateSize({ animate: false });
            }
          })
        : null;
    if (observer && containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => {
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      hasMountedViewRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch tile layers cleanly
  useEffect(() => {
    const group = baseLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (activeLayer === 'esri-satellite') {
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 18,
          attribution: 'Tiles © Esri, Maxar, Earthstar Geographics',
        }
      ).addTo(group);
      // Clean place labels over satellite
      L.tileLayer(
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 18,
          opacity: 0.78,
        }
      ).addTo(group);
    } else if (activeLayer === 'nasa-modis') {
      // Underlying dark/OSM reference so high zoom levels remain crystal clear
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 18,
        opacity: 0.45,
        attribution: '© OpenStreetMap · NASA EOSDIS GIBS MODIS Terra',
      }).addTo(group);
      // NASA GIBS MODIS Terra Corrected Reflectance Bands 7-2-1 (water/flood detection false-color)
      L.tileLayer(
        'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_Bands721/default/2025-07-15/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg',
        {
          maxNativeZoom: 9,
          maxZoom: 18,
          opacity: 0.68,
          attribution: 'NASA GIBS MODIS Bands 7-2-1 Flood Composite',
        }
      ).addTo(group);
    } else {
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap contributors',
      }).addTo(group);
    }
  }, [activeLayer]);

  // Smooth pan when selected center changes (skip initial mount where L.map already sets center/zoom)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!hasMountedViewRef.current) {
      hasMountedViewRef.current = true;
      return;
    }
    const currentZoom = Number.isFinite(map.getZoom()) ? map.getZoom() : zoom;
    safeMoveView(map, center.lat, center.lng, Math.max(currentZoom, zoom), 0.9);
  }, [center.lat, center.lng, zoom]);

  // Render flood risk polygons, target crosshair, and Overpass infrastructure
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // Draw concentric risk polygons from outermost to innermost
    polygons.forEach((poly) => {
      const styleMap: Record<RiskPolygon['level'], L.PolylineOptions> = {
        moderate: {
          color: '#eab308',
          weight: 1.5,
          dashArray: '5, 5',
          fillColor: '#eab308',
          fillOpacity: 0.14,
        },
        high: {
          color: '#f97316',
          weight: 2,
          fillColor: '#f97316',
          fillOpacity: 0.24,
        },
        severe: {
          color: '#ef4444',
          weight: 2.5,
          fillColor: '#ef4444',
          fillOpacity: 0.34,
        },
      };

      const layer = L.polygon(poly.coordinates, styleMap[poly.level]).addTo(group);
      layer.bindPopup(
        `<div style="font-size:12px;line-height:1.45;">
          <div style="font-weight:600;color:#f8fafc;">${escapeText(poly.label)}</div>
          <div style="color:#94a3b8;font-family:'IBM Plex Mono',monospace;margin-top:4px;">
            Depth: ${escapeText(poly.estimatedDepthM)}<br/>
            Area: ${poly.areaKm2} km²
          </div>
        </div>`
      );
    });

    // Plot infrastructure markers
    infrastructure.forEach((item) => {
      const marker = L.marker([item.lat, item.lng], {
        icon: createPinIcon(item.category, item.exposure),
      }).addTo(group);
      const catLabel =
        item.category === 'hospital'
          ? 'Hospital / Medical'
          : item.category === 'shelter'
            ? 'Emergency Shelter'
            : 'Major Road Corridor';
      const expColor =
        item.exposure === 'Inside Severe Zone'
          ? '#f87171'
          : item.exposure === 'High Risk Zone'
            ? '#fb923c'
            : item.exposure === 'Moderate Watch'
              ? '#facc15'
              : '#34d399';
      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.45;min-width:180px;">
          <div style="color:#94a3b8;font-size:10px;text-transform:uppercase;letter-spacing:0.06em;">${escapeText(catLabel)}</div>
          <div style="font-weight:600;color:#f8fafc;margin-top:2px;">${escapeText(item.name)}</div>
          <div style="margin-top:6px;font-family:'IBM Plex Mono',monospace;font-size:11px;color:${expColor};">
            ${escapeText(item.exposure)}
          </div>
          <div style="color:#94a3b8;font-family:'IBM Plex Mono',monospace;font-size:11px;margin-top:2px;">
            ${item.distanceKm.toFixed(2)} km from epicenter${item.notes ? ` · ${escapeText(item.notes)}` : ''}
          </div>
        </div>`
      );
    });

    // Active assessment target pin
    L.marker([center.lat, center.lng], {
      icon: createPinIcon('target'),
      zIndexOffset: 500,
    })
      .addTo(group)
      .bindPopup(
        `<div style="font-size:12px;line-height:1.45;">
          <div style="font-weight:600;color:#38bdf8;">${escapeText(locationLabel)}</div>
          <div style="color:#94a3b8;font-family:'IBM Plex Mono',monospace;margin-top:2px;">
            ${center.lat.toFixed(4)}° N, ${center.lng.toFixed(4)}° E
          </div>
        </div>`
      );
  }, [center.lat, center.lng, infrastructure, locationLabel, polygons]);

  // Render live regional incident markers from WebSocket hub
  useEffect(() => {
    const group = incidentsGroupRef.current;
    if (!group) return;
    group.clearLayers();

    incidents.forEach((inc) => {
      const dist = Math.hypot(inc.coordinates.lat - center.lat, inc.coordinates.lng - center.lng);
      if (dist < 0.08) return; // Don't overlap the active target center

      const ringColor =
        inc.severityScore >= 8 ? '#ef4444' : inc.severityScore >= 6 ? '#f59e0b' : '#38bdf8';

      const marker = L.circleMarker([inc.coordinates.lat, inc.coordinates.lng], {
        radius: 8,
        color: ringColor,
        weight: 2,
        fillColor: ringColor,
        fillOpacity: 0.45,
      }).addTo(group);

      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectIncidentRef.current(inc);
      });

      marker.bindTooltip(
        `${inc.location} · ${inc.severityScore.toFixed(1)}/10`,
        { direction: 'top', offset: [0, -8] }
      );
    });
  }, [center.lat, center.lng, incidents]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    safeMoveView(map, center.lat, center.lng, zoom, 0.6);
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-[#080c12]"
      data-testid="flood-map-container"
    >
      <div ref={containerRef} className="h-full w-full cursor-crosshair" />

      {/* Top-Left: Layer Switcher HUD */}
      <div className="pointer-events-none absolute top-3 left-3 z-[400] flex max-w-[calc(100%-64px)] flex-col gap-2">
        <div
          className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg border border-[#1f2b3e] bg-[#0e141f]/92 p-1 shadow-lg backdrop-blur-md"
          role="group"
          aria-label="Satellite map layer switcher"
        >
          <span className="hidden items-center gap-1.5 px-2 text-xs font-medium text-slate-400 sm:flex">
            <Layers className="h-3.5 w-3.5 text-sky-400" />
            Layer
          </span>
          {LAYER_OPTIONS.map((layer) => {
            const active = activeLayer === layer.id;
            return (
              <button
                key={layer.id}
                type="button"
                onClick={() => onLayerChange(layer.id)}
                title={layer.label}
                aria-pressed={active}
                className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
                    : 'text-slate-300 hover:bg-[#1a2538] hover:text-white'
                }`}
              >
                {layer.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Active location & coordinate readout */}
        <div className="pointer-events-auto flex w-fit items-center gap-3 rounded-lg border border-[#1f2b3e] bg-[#0e141f]/90 px-3 py-1.5 text-xs backdrop-blur-md">
          <div className="flex items-center gap-1.5 text-slate-200">
            <Crosshair className="h-3.5 w-3.5 text-sky-400" />
            <span className="font-medium truncate max-w-[180px]">{locationLabel}</span>
          </div>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-slate-400">
            {center.lat.toFixed(4)}°, {center.lng.toFixed(4)}°
          </span>
          <button
            type="button"
            onClick={handleRecenter}
            aria-label="Recenter map on selected location"
            className="ml-1 rounded p-0.5 text-slate-400 hover:bg-[#1a2538] hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Non-overlapping assessment progress notice */}
        {isAssessing && (
          <div className="pointer-events-none w-fit rounded-lg border border-sky-500/40 bg-[#0e141f]/95 px-3 py-1.5 text-xs font-medium text-sky-300 shadow-lg backdrop-blur-md">
            Analyzing satellite & weather sector…
          </div>
        )}
      </div>

      {/* Bottom-Left: Flood Zone & Infrastructure Legend */}
      <div className="pointer-events-auto absolute bottom-5 left-3 z-[400] hidden max-w-[92%] flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-[#1f2b3e] bg-[#0e141f]/90 px-3 py-2 text-[11px] text-slate-300 shadow-lg backdrop-blur-md sm:flex">
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block h-2.5 w-2.5 rounded-sm border border-red-500 bg-red-500/40" />
          Severe Core
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block h-2.5 w-2.5 rounded-sm border border-orange-500 bg-orange-500/35" />
          High Risk
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block h-2.5 w-2.5 rounded-sm border border-yellow-500 border-dashed bg-yellow-500/25" />
          Moderate Watch
        </span>
        <span className="text-slate-600" aria-hidden="true">|</span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 font-mono text-[10px] font-bold text-[#080c12]">+</span>
          Hospital
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 font-mono text-[10px] font-bold text-[#080c12]">H</span>
          Shelter
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 font-mono text-[10px] font-bold text-[#080c12]">!</span>
          Major Road
        </span>
      </div>

      {/* Bottom-Right hint above attribution */}
      <div className="pointer-events-none absolute right-3 bottom-7 z-[400] hidden rounded border border-[#1f2b3e] bg-[#0e141f]/80 px-2.5 py-1 text-[11px] text-slate-400 backdrop-blur-sm lg:block">
        Click anywhere on map to assess a new sector
      </div>
    </div>
  );
};
