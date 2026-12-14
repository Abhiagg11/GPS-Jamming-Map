import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleMarker,
  MapContainer,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import { Globe, LocateFixed, MapPin, Minus, Plus } from 'lucide-react';
import {
  corridorPolygon,
  greatCirclePoints,
  haversineKm,
  initialBearingDeg,
} from '../lib/route';
import type { Feature, Geometry } from 'geojson';
import L from 'leaflet';
import type {
  ActiveSeverity,
  Airport,
  InterferenceHex,
  RouteWaypoint,
} from '../lib/types';
import InterferenceLayer from './InterferenceLayer';

export type BasemapStyle = 'street' | 'topo' | 'satellite';

interface Props {
  hexes: InterferenceHex[];
  route: [number, number][] | null;
  stops: RouteWaypoint[];
  corridorKm: number;
  darkMode: boolean;
  basemap: BasemapStyle;
  visibleSeverities: Record<ActiveSeverity, boolean>;
  highlightedCellIds?: Set<string>;
  selectedCellId?: string | null;
  focusTarget: { lat: number; lon: number; zoom?: number; nonce: number } | null;
  fitRouteNonce: number;
  resetNonce: number;
  desktopPanelOpen?: boolean;
  pinnedAirport?: Airport | null;
  onSelectStopRole: (role: 'from' | 'to', waypoint: RouteWaypoint) => void;
  onFitRoute: () => void;
  onResetWorld: () => void;
}

interface HoveredCountryInfo {
  name: string;
  iso: string;
  continent: string;
  subregion: string;
}

function getCountryMeta(feature?: Feature<Geometry, Record<string, unknown>>): HoveredCountryInfo | null {
  const p = feature?.properties;
  if (!p) return null;
  const name = String(p.NAME ?? p.NAME_EN ?? p.ADMIN ?? '').trim();
  if (!name) return null;
  const iso = String(p.ISO_A3 ?? p.ADM0_A3 ?? '').trim();
  const continent = String(p.CONTINENT ?? '').trim();
  const subregion = String(p.SUBREGION ?? '').trim();
  return { name, iso: iso && iso !== '-99' ? iso : '', continent, subregion };
}

function CountryHoverLayer({
  enabled,
  darkSurface,
  onHoverChange,
}: {
  enabled: boolean;
  darkSurface: boolean;
  onHoverChange: (info: HoveredCountryInfo | null) => void;
}) {
  const map = useMap();
  const [geoData, setGeoData] = useState(null);
  const enabledRef = useRef(enabled);
  const darkSurfaceRef = useRef(darkSurface);
  const onHoverChangeRef = useRef(onHoverChange);
  const hoveredNameRef = useRef(null as string | null);
  const layersByNameRef = useRef(new Map());
  const clearTimerRef = useRef(null as number | null);

  enabledRef.current = enabled;
  darkSurfaceRef.current = darkSurface;
  onHoverChangeRef.current = onHoverChange;

  useEffect(() => {
    let active = true;
    fetch('/data/world-countries.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && Array.isArray(data.features)) {
          setGeoData(data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  const idleStyle = useCallback(
    () => ({
      color: '#0284c7',
      weight: 0,
      opacity: 0,
      fillColor: '#0284c7',
      fillOpacity: 0.01,
      interactive: true,
    }),
    []
  );

  const activeStyle = useCallback(
    () => ({
      color: darkSurfaceRef.current ? '#38bdf8' : '#0284c7',
      weight: 2,
      opacity: 0.95,
      fillColor: darkSurfaceRef.current ? '#0ea5e9' : '#0284c7',
      fillOpacity: darkSurfaceRef.current ? 0.25 : 0.18,
      interactive: true,
    }),
    []
  );

  const applyCountryHighlight = useCallback(
    (countryName: string | null) => {
      const prevName = hoveredNameRef.current;
      if (prevName && prevName !== countryName) {
        const prevLayers = layersByNameRef.current.get(prevName) ?? [];
        for (const l of prevLayers) {
          l.setStyle(idleStyle());
        }
      }
      hoveredNameRef.current = countryName;
      if (countryName) {
        const nextLayers = layersByNameRef.current.get(countryName) ?? [];
        for (const l of nextLayers) {
          l.setStyle(activeStyle());
        }
      }
    },
    [activeStyle, idleStyle]
  );

  useEffect(() => {
    if (!enabled || !geoData) {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      hoveredNameRef.current = null;
      onHoverChangeRef.current(null);
      return;
    }

    const paneName = 'country-hover-pane';
    let pane = map.getPane(paneName);
    if (!pane) {
      pane = map.createPane(paneName);
    }
    pane.style.zIndex = '410';
    pane.style.pointerEvents = 'auto';

    layersByNameRef.current.clear();
    hoveredNameRef.current = null;

    const leafletGeo = L.geoJSON(geoData, {
      pane: paneName,
      interactive: true,
      style: () => idleStyle(),
      onEachFeature: (feature, layer) => {
        const meta = getCountryMeta(feature);
        if (!meta) return;

        const pathLayer = layer;
        const list = layersByNameRef.current.get(meta.name) ?? [];
        list.push(pathLayer);
        layersByNameRef.current.set(meta.name, list);

        const activate = () => {
          if (!enabledRef.current) return;
          if (clearTimerRef.current !== null) {
            window.clearTimeout(clearTimerRef.current);
            clearTimerRef.current = null;
          }
          if (hoveredNameRef.current !== meta.name) {
            applyCountryHighlight(meta.name);
          }
          onHoverChangeRef.current(meta);
        };

        layer.on({
          mouseover: activate,
          mousemove: activate,
          mouseout: () => {
            if (!enabledRef.current) return;
            if (clearTimerRef.current !== null) {
              window.clearTimeout(clearTimerRef.current);
            }
            clearTimerRef.current = window.setTimeout(() => {
              if (hoveredNameRef.current === meta.name) {
                applyCountryHighlight(null);
                onHoverChangeRef.current(null);
              }
            }, 40);
          },
          click: () => {
            if (!enabledRef.current) return;
            const bounds = (layer as L.Polygon).getBounds?.();
            if (bounds && bounds.isValid()) {
              map.fitBounds(bounds, { padding: [28, 28], maxZoom: 6 });
            }
          },
        });
      },
    });

    leafletGeo.addTo(map);

    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      hoveredNameRef.current = null;
      layersByNameRef.current.clear();
      onHoverChangeRef.current(null);
      map.removeLayer(leafletGeo);
    };
  }, [enabled, geoData, map, applyCountryHighlight, idleStyle]);

  useEffect(() => {
    if (enabled && hoveredNameRef.current) {
      const currLayers = layersByNameRef.current.get(hoveredNameRef.current) ?? [];
      for (const l of currLayers) {
        l.setStyle(activeStyle());
      }
    }
  }, [enabled, darkSurface, activeStyle]);

  return null;
}

function MapController({
  route,
  focusTarget,
  fitRouteNonce,
  resetNonce,
  desktopPanelOpen,
}: {
  route: [number, number][] | null;
  focusTarget: { lat: number; lon: number; zoom?: number; nonce: number } | null;
  fitRouteNonce: number;
  resetNonce: number;
  desktopPanelOpen: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    if (route?.length) {
      map.fitBounds(route, {
        padding: [46, 46],
        maxZoom: 7,
        animate: true,
      });
    }
  }, [map, route]);

  useEffect(() => {
    if (fitRouteNonce > 0 && route?.length) {
      map.fitBounds(route, {
        padding: [46, 46],
        maxZoom: 7,
        animate: true,
      });
    }
  }, [map, fitRouteNonce, route]);

  useEffect(() => {
    if (focusTarget) {
      map.setView([focusTarget.lat, focusTarget.lon], focusTarget.zoom ?? 7, {
        animate: true,
      });
    }
  }, [map, focusTarget]);

  useEffect(() => {
    if (resetNonce > 0) {
      map.setView([22, 10], 2, { animate: true });
    }
  }, [map, resetNonce]);

  useEffect(() => {
    map.invalidateSize({ animate: false, pan: false });
    const timer = window.setTimeout(() => {
      map.invalidateSize({ animate: false, pan: false });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [map, desktopPanelOpen]);

  return null;
}

function FloatingMapToolbar({
  hasRoute,
  countryHoverEnabled,
  onToggleCountryHover,
  onFitRoute,
  onResetWorld,
}: {
  hasRoute: boolean;
  countryHoverEnabled: boolean;
  onToggleCountryHover: () => void;
  onFitRoute: () => void;
  onResetWorld: () => void;
}) {
  const map = useMap();

  return (
    <div className="map-floating-controls" aria-label="Map view controls">
      {hasRoute && (
        <button
          type="button"
          className="map-ctrl-btn"
          onClick={onFitRoute}
          title="Fit route in view"
          aria-label="Fit route in view"
        >
          <LocateFixed size={14} />
        </button>
      )}
      <button
        type="button"
        className="map-ctrl-btn"
        onClick={onResetWorld}
        title="Reset to world view"
        aria-label="Reset to world view"
      >
        <Globe size={14} />
      </button>
      <button
        type="button"
        className={`map-ctrl-btn ${countryHoverEnabled ? 'is-active' : ''}`}
        onClick={onToggleCountryHover}
        title={countryHoverEnabled ? 'Exit country hover mode (restores hexagons)' : 'Country hover (hides hexagons while active)'}
        aria-label="Toggle country hover mode"
        aria-pressed={countryHoverEnabled}
      >
        <MapPin size={14} />
      </button>
      <button
        type="button"
        className="map-ctrl-btn"
        onClick={() => map.zoomIn()}
        title="Zoom in"
        aria-label="Zoom in"
      >
        <Plus size={14} />
      </button>
      <button
        type="button"
        className="map-ctrl-btn"
        onClick={() => map.zoomOut()}
        title="Zoom out"
        aria-label="Zoom out"
      >
        <Minus size={14} />
      </button>
    </div>
  );
}

export default function MapView({
  hexes,
  route,
  stops,
  corridorKm,
  darkMode,
  basemap,
  visibleSeverities,
  highlightedCellIds,
  selectedCellId,
  focusTarget,
  fitRouteNonce,
  resetNonce,
  desktopPanelOpen,
  pinnedAirport,
  onSelectStopRole,
  onFitRoute,
  onResetWorld,
}: Props) {
  const isDarkSurface = darkMode || basemap === 'satellite';
  const [countryHoverEnabled, setCountryHoverEnabled] = useState(false);
  const [hoveredCountry, setHoveredCountry] = useState<HoveredCountryInfo | null>(null);
  const hasRoute = Boolean(route && route.length >= 2);

  const bufferBand = useMemo(() => {
    if (!route || route.length < 2) return null;
    return corridorPolygon(route, corridorKm);
  }, [route, corridorKm]);

  const legMidpoints = useMemo(() => {
    if (stops.length < 2 || stops.length > 6) return [];
    const items: {
      key: string;
      center: [number, number];
      label: string;
    }[] = [];

    for (let i = 0; i < stops.length - 1; i += 1) {
      const a: [number, number] = [
        stops[i].latitude_deg,
        stops[i].longitude_deg,
      ];
      const b: [number, number] = [
        stops[i + 1].latitude_deg,
        stops[i + 1].longitude_deg,
      ];
      const pts = greatCirclePoints(a, b, 24);
      const mid = pts[Math.floor(pts.length / 2)] ?? a;
      const km = Math.round(haversineKm(a, b));
      const brg = Math.round(initialBearingDeg(a, b));
      items.push({
        key: `${stops[i].id}-${stops[i + 1].id}-${i}`,
        center: mid,
        label: `L${i + 1} · ${km.toLocaleString()} km · ${brg}°`,
      });
    }

    return items;
  }, [stops]);

  return (
    <MapContainer
      center={[22, 10]}
      zoom={2}
      minZoom={2}
      maxZoom={10}
      zoomControl={false}
      worldCopyJump
      preferCanvas
    >
      {basemap === 'satellite' ? (
        <>
          <TileLayer
            key="esri-imagery"
            attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community"
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            maxZoom={18}
          />
          <TileLayer
            key="esri-imagery-labels"
            attribution=""
            url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
            maxZoom={18}
          />
        </>
      ) : basemap === 'topo' ? (
        <TileLayer
          key={`esri-topo-${darkMode ? 'dark' : 'light'}`}
          attribution="Tiles &copy; Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), and the GIS User Community"
          url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"
            className="topo-tile-layer"
          maxZoom={18}
        />
      ) : darkMode ? (
        <>
          <TileLayer
            key="esri-dark-base"
            attribution="Tiles &copy; Esri, HERE, Garmin, OpenStreetMap contributors"
            url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
            maxZoom={16}
          />
          <TileLayer
            key="esri-dark-reference"
            attribution=""
            url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
              className="dark-ref-tile-layer"
            maxZoom={16}
          />
        </>
      ) : (
        <TileLayer
          key="esri-light"
          attribution="Tiles &copy; <a href='https://www.esri.com/'>Esri</a> | Sources: Esri, HERE, Garmin, USGS, Intermap, NRCAN, METI, and the GIS User Community"
          url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
          maxZoom={18}
        />
      )}

      {!pinnedAirport && !countryHoverEnabled && (


        <InterferenceLayer
        hexes={hexes}
        visibleSeverities={visibleSeverities}
        highlightedCellIds={highlightedCellIds}
        selectedCellId={selectedCellId}
        hasActiveRoute={hasRoute}
        darkMode={isDarkSurface}
      />


      )}

      {bufferBand && bufferBand.length > 2 && (
        <Polygon
          positions={bufferBand}
          pathOptions={{
            color: isDarkSurface ? '#60a5fa' : '#2563eb',
            weight: 1,
            opacity: 0.42,
            fillColor: isDarkSurface ? '#3b82f6' : '#2563eb',
            fillOpacity: 0.07,
            interactive: false,
          }}
        />
      )}

      {route && (
        <Polyline
          positions={route}
          pathOptions={{
            color: isDarkSurface ? '#7dd3fc' : '#1d4ed8',
            weight: 2.6,
            opacity: 0.95,
            dashArray: '7 7',
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }}
        />
      )}

      {legMidpoints.map((leg) => (
        <CircleMarker
          key={leg.key}
          center={leg.center}
          radius={3}
          pathOptions={{
            color: isDarkSurface ? '#7dd3fc' : '#1d4ed8',
            weight: 1.5,
            fillColor: isDarkSurface ? '#0f172a' : '#ffffff',
            fillOpacity: 1,
          }}
        >
          <Tooltip direction="right" offset={[8, 0]} opacity={0.96}>
            {leg.label}
          </Tooltip>
        </CircleMarker>
      ))}

      {stops.map((stop, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === stops.length - 1;
        const isMajorNode = isFirst || isLast || stop.kind === 'airport';
        const roleLabel = isFirst
          ? 'Origin'
          : isLast
            ? 'Destination'
            : stop.kind === 'airport'
              ? 'Airport'
              : 'Waypoint #' + (idx + 1);
        const fillColor = isFirst
          ? '#2563eb'
          : isLast
            ? '#10b981'
            : stop.kind === 'airport'
              ? '#d97706'
              : '#38bdf8';

        const badgeClass = isFirst
          ? 'route-node-badge is-origin'
          : isLast
            ? 'route-node-badge is-dest'
            : 'route-node-badge';

        return (
          <CircleMarker
            key={stop.id + '-' + idx}
            center={[stop.latitude_deg, stop.longitude_deg]}
            radius={isFirst || isLast ? 6.5 : isMajorNode ? 5.5 : 4}
            pathOptions={{
              color: '#ffffff',
              weight: isMajorNode ? 2 : 1.5,
              fillColor: fillColor,
              fillOpacity: 1,
            }}
          >
            {isMajorNode ? (
              <Tooltip
                permanent
                direction="right"
                offset={[10, 0]}
                className={badgeClass}
              >
                {stop.id}
              </Tooltip>
            ) : (
              <Tooltip direction="top" offset={[0, -6]}>
                {(idx + 1) + '. ' + stop.id + (stop.airway ? ' (' + stop.airway + ')' : '')}
              </Tooltip>
            )}
            <Popup>
              <div className="airport-popup">
                <div className="airport-popup-tag">{roleLabel}</div>
                <strong>
                  {stop.id}
                  {stop.name && stop.name !== stop.id ? ' · ' + stop.name : ''}
                </strong>
                <div className="airport-popup-coords">
                  {stop.latitude_deg.toFixed(2)}°, {stop.longitude_deg.toFixed(2)}°
                  {stop.airway ? ' · AWY ' + stop.airway : ''}
                  {stop.fir ? ' · FIR ' + stop.fir : ''}
                  {stop.etaUtc ? ' · ' + stop.etaUtc + ' UTC' : ''}
                </div>
                <div className="airport-popup-actions">
                  <button
                    type="button"
                    onClick={() => onSelectStopRole('from', stop)}
                  >
                    Set FROM
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectStopRole('to', stop)}
                  >
                    Set TO
                  </button>
                </div>
              </div>
            </Popup>
          </CircleMarker>
        );
      })}

      <FloatingMapToolbar
          hasRoute={hasRoute}
          countryHoverEnabled={countryHoverEnabled}
          onToggleCountryHover={() => setCountryHoverEnabled((v) => !v)}
          onFitRoute={onFitRoute}
          onResetWorld={onResetWorld}
        />

      {pinnedAirport && (
        <CircleMarker
          center={[pinnedAirport.latitude_deg, pinnedAirport.longitude_deg]}
          radius={9}
          pathOptions={{
            color: '#ffffff',
            weight: 2.5,
            fillColor: '#0ea5e9',
            fillOpacity: 0.95,
          }}
        >
          <Popup>
            <div>
              <strong>{pinnedAirport.iata_code}</strong> — {pinnedAirport.name}
              {pinnedAirport.municipality ? ` (${pinnedAirport.municipality}${pinnedAirport.iso_country ? `, ${pinnedAirport.iso_country}` : ''})` : pinnedAirport.iso_country ? ` (${pinnedAirport.iso_country})` : ''}
              <div>
                {pinnedAirport.latitude_deg.toFixed(4)}, {pinnedAirport.longitude_deg.toFixed(4)}
              </div>
            </div>
          </Popup>
        </CircleMarker>
      )}

      <CountryHoverLayer
        enabled={countryHoverEnabled}
        darkSurface={isDarkSurface}
        onHoverChange={setHoveredCountry}
      />

      <MapController
        route={route}
        focusTarget={focusTarget}
        fitRouteNonce={fitRouteNonce}
        resetNonce={resetNonce}
        desktopPanelOpen={Boolean(desktopPanelOpen)}
      />
        {countryHoverEnabled && hoveredCountry && (
          <div className="country-hover-hud" role="status" aria-live="polite">
            <div className="country-hover-name">
              <span>{hoveredCountry.name}</span>
              {hoveredCountry.iso && (
                <span className="country-hover-iso">{hoveredCountry.iso}</span>
              )}
            </div>
            {(hoveredCountry.subregion || hoveredCountry.continent) && (
              <div className="country-hover-region">
                {[hoveredCountry.subregion, hoveredCountry.continent]
                  .filter((v, idx, arr) => v && arr.indexOf(v) === idx)
                  .join(" · ")}
              </div>
            )}
          </div>
        )}
      </MapContainer>
  );
}
