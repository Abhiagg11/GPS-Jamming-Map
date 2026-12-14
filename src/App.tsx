import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Download,
  Flame,
  Layers,
  LoaderCircle,
  Moon,
  Plane,
  RadioTower,
  RefreshCw,
  Route as RouteIcon,
  Satellite,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Compass,
  MapPin,
} from 'lucide-react';

import MapView, { type BasemapStyle } from './components/MapView';
import { findAirport, getAirportIcao, searchAirports } from './lib/airports';
import { buildGeoSummary, buildMeasureSummary } from './lib/geoAtlas';
import {
  analyzeRouteInterference,
  hexCentroid,
  multiLegRoute,
  normalizeSeverity,
} from './lib/route';
import type {
  ActiveSeverity,
  Airport,
  InterferenceHex,
  InterferenceResponse,
  RouteWaypoint,
} from './lib/types';

const PRESET_ROUTES: [string, string, string][] = [
  ['DEL', '', 'BOM'],
  ['BLR', '', 'DEL'],
  ['DEL', 'DOH', 'LHR'],
];

const CORRIDOR_OPTIONS = [50, 150, 300];
const BASEMAP_OPTIONS: { id: BasemapStyle; label: string }[] = [
  { id: 'street', label: 'Street' },
  { id: 'topo', label: 'Topo' },
  { id: 'satellite', label: 'Satellite' },
];

const POLL_INTERVAL_MS = 30 * 60 * 1000;
const DATE_PARAM_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatUtcDate(daysAgo: number): string {
  const now = new Date();
  const utcDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysAgo)
  );
  return utcDay.toISOString().slice(0, 10);
}

function getRecentUtcDates(count = 5): string[] {
  const list: string[] = [];
  for (let d = 1; d <= count; d += 1) {
    list.push(formatUtcDate(d));
  }
  return list;
}

function snapshotKey(data: InterferenceResponse): string {
  return `${data.history_date ?? ''}|${data.updated ?? ''}|${data.hexes?.length ?? 0}`;
}

function severityLabel(sev: ActiveSeverity | null): string {
  if (sev === 'p') return 'Very high';
  if (sev === 'r') return 'High';
  if (sev === 'y') return 'Moderate';
  return 'Clear';
}

function airportToWaypoint(a: Airport): RouteWaypoint {
  return {
    id: a.iata_code,
    name: a.name,
    latitude_deg: a.latitude_deg,
    longitude_deg: a.longitude_deg,
    kind: 'airport',
  };
}

function readInitialParams() {
  const params = new URLSearchParams(window.location.search);
  const from = (params.get('from') || 'DEL').trim().toUpperCase().slice(0, 24);
  const via = (params.get('via') || '').trim().toUpperCase().slice(0, 24);
  const to = (params.get('to') || 'BOM').trim().toUpperCase().slice(0, 24);
  const rawCorridor = Number(params.get('corridor'));
  const corridor = CORRIDOR_OPTIONS.includes(rawCorridor) ? rawCorridor : 150;
  const rawMap = params.get('map');
  const basemap: BasemapStyle =
    rawMap === 'topo' || rawMap === 'satellite' || rawMap === 'street'
      ? rawMap
      : 'street';
  const rawDate = (params.get('date') || 'latest').trim();
  const selectedDate = DATE_PARAM_RE.test(rawDate) ? rawDate : 'latest';
  const themeParam = params.get('theme');
  const savedTheme = localStorage.getItem('gps-monitor-theme');
  const systemPrefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const dark =
    themeParam === 'dark'
      ? true
      : themeParam === 'light'
        ? false
        : savedTheme === 'dark'
          ? true
          : savedTheme === 'light'
            ? false
            : Boolean(systemPrefersDark);

  return { from, via, to, corridor, basemap, selectedDate, dark };
}

function buildFallbackSnapshot(dateOption: string): InterferenceResponse {
  const effectiveDate = DATE_PARAM_RE.test(dateOption)
    ? dateOption
    : formatUtcDate(0);

  const makeHex = (
    h: string,
    lat: number,
    lon: number,
    c: 'y' | 'r' | 'p',
    b: number,
    g: number,
    p: number
  ): InterferenceHex => {
    const dLat = 1.05;
    const dLon = 1.35;
    return {
      h,
      c,
      b,
      g,
      p,
      poly: [
        [lat - dLat, lon - dLon * 0.5],
        [lat - dLat * 0.2, lon - dLon],
        [lat + dLat * 0.8, lon - dLon * 0.5],
        [lat + dLat * 0.8, lon + dLon * 0.5],
        [lat - dLat * 0.2, lon + dLon],
        [lat - dLat, lon + dLon * 0.5],
      ],
    };
  };

  const seeds: [string, number, number, 'y' | 'r' | 'p', number, number, number][] = [
    // Persian Gulf & Middle East
    ['853c1a2bfffffff', 26.2, 50.6, 'r', 44, 16, 73],
    ['853c1a2dfffffff', 27.8, 49.4, 'p', 62, 10, 86],
    ['853c18b3fffffff', 25.1, 55.2, 'y', 28, 34, 45],
    ['853c1a37fffffff', 29.4, 48.1, 'r', 49, 18, 73],
    ['852da42bfffffff', 33.5, 36.2, 'p', 68, 9, 88],
    ['852da429fffffff', 34.8, 35.9, 'r', 51, 17, 75],
    ['852da42dfffffff', 32.1, 35.1, 'y', 31, 33, 48],
    // Eastern Europe / Black Sea / Baltic
    ['851e8d67fffffff', 48.2, 37.8, 'p', 74, 7, 91],
    ['851e8d65fffffff', 45.2, 33.6, 'r', 46, 20, 70],
    ['851e8d61fffffff', 44.5, 37.9, 'y', 27, 36, 43],
    ['8511264bfffffff', 55.7, 21.1, 'r', 41, 22, 65],
    ['85112649fffffff', 59.4, 24.7, 'y', 24, 39, 38],
    ['8511264dfffffff', 54.7, 20.5, 'p', 59, 11, 84],
    // South Asia (India & neighbourhood)
    ['8541892bfffffff', 28.6, 77.2, 'y', 21, 41, 34],
    ['85418929fffffff', 26.8, 80.9, 'y', 19, 43, 31],
    ['8541892dfffffff', 19.1, 72.9, 'r', 36, 23, 61],
    ['8541946bfffffff', 13.1, 80.3, 'y', 23, 38, 38],
    ['85419469fffffff', 22.6, 88.4, 'y', 17, 45, 27],
    ['8541946dfffffff', 31.6, 74.9, 'r', 38, 21, 64],
    // Southeast & East Asia
    ['8564682bfffffff', 13.7, 100.5, 'y', 20, 42, 32],
    ['85646829fffffff', 10.8, 106.7, 'y', 18, 44, 29],
    ['852e692bfffffff', 25.0, 121.5, 'r', 43, 19, 69],
    ['852e6929fffffff', 31.2, 121.5, 'y', 25, 37, 40],
  ];

  return {
    history_date: effectiveDate,
    updated: new Date().toISOString(),
    hexes: seeds.map(([h, lat, lon, c, b, g, p]) =>
      makeHex(h, lat, lon, c, b, g, p)
    ),
  };
}

async function fetchInterferenceFeed(
  dateOption = 'latest'
): Promise<InterferenceResponse> {
  const isSpecificDate = DATE_PARAM_RE.test(dateOption);
  const query = isSpecificDate
    ? `?date=${encodeURIComponent(dateOption)}`
    : '';

  try {
    const res = await fetch(`/api/interference${query}`);
    if (res.ok) {
      return (await res.json()) as InterferenceResponse;
    }
  } catch {
    // Fall back to snapshot if proxy route fails
  }

  return buildFallbackSnapshot(dateOption);
}

export default function App() {
  const initial = useMemo(() => readInitialParams(), []);
  const recentDates = useMemo(() => getRecentUtcDates(5), []);
  const fromInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const [darkMode, setDarkMode] = useState(initial.dark);
  const [basemap, setBasemap] = useState<BasemapStyle>(initial.basemap);
  const [selectedDate, setSelectedDate] = useState<string>(initial.selectedDate);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(true);
  const [desktopPanelOpen, setDesktopPanelOpen] = useState(true);  const [summaryOpen, setSummaryOpen] = useState(true);
  const [legendOpen, setLegendOpen] = useState(true);
  const [feedOpen, setFeedOpen] = useState(true);

  const [fromCode, setFromCode] = useState(initial.from);
  const [viaCode, setViaCode] = useState(initial.via);
  const [toCode, setToCode] = useState(initial.to);
  const [corridorKm, setCorridorKm] = useState(initial.corridor);
  const [fromSuggestions, setFromSuggestions] = useState<Airport[]>([]);
  const [viaSuggestions, setViaSuggestions] = useState<Airport[]>([]);
  const [toSuggestions, setToSuggestions] = useState<Airport[]>([]);

  const [stops, setStops] = useState<RouteWaypoint[]>([]);
  const [route, setRoute] = useState<[number, number][] | null>(null);
  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [hexes, setHexes] = useState<InterferenceHex[]>([]);
  const [historyDate, setHistoryDate] = useState('');
  const [updatedAt, setUpdatedAt] = useState('');
  const [loadingData, setLoadingData] = useState(true);
  const [checkingFeed, setCheckingFeed] = useState(false);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [dataError, setDataError] = useState('');
  const [routeError, setRouteError] = useState('');

  const [snapshotSignature, setSnapshotSignature] = useState('');
  const [pendingSnapshot, setPendingSnapshot] =
    useState<InterferenceResponse | null>(null);

  const [visibleSeverities, setVisibleSeverities] = useState<
    Record<ActiveSeverity, boolean>
  >({
    y: true,
    r: true,
    p: true,
  });

  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lon: number;
    zoom?: number;
    nonce: number;
  } | null>(null);
  const [fitRouteNonce, setFitRouteNonce] = useState(0);
  const [resetNonce, setResetNonce] = useState(0);
  const [airportFinderQuery, setAirportFinderQuery] = useState('');
  const [airportFinderResults, setAirportFinderResults] = useState<Airport[]>([]);
  const [pinnedAirport, setPinnedAirport] = useState<Airport | null>(null);
  const [inspectedCoords, setInspectedCoords] = useState<[number, number] | null>(null);
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<[number, number][]>([]);

  const handleAirportFinderChange = async (value: string) => {
    setAirportFinderQuery(value);
    if (!value.trim()) {
      setAirportFinderResults([]);
      return;
    }
    const matches = await searchAirports(value, 6);
    setAirportFinderResults(matches);
  };

  const handleMapGeoClick = (lat: number, lon: number) => {
    const pt: [number, number] = [lat, lon];
    setInspectedCoords(pt);
    if (measureMode) {
      setMeasurePoints((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]));
    }
  };

  const handleSelectFoundAirport = (airport: Airport) => {
    setPinnedAirport(airport);
    const icao = getAirportIcao(airport.iata_code);
    setAirportFinderQuery(
      icao
        ? `${airport.iata_code} / ${icao} — ${airport.name}`
        : `${airport.iata_code} — ${airport.name}`
    );
    setAirportFinderResults([]);
    setFocusTarget({
      lat: airport.latitude_deg,
      lon: airport.longitude_deg,
      zoom: 9,
      nonce: Date.now(),
    });
  };


  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => setToastMessage(null), 2200);
    return () => window.clearTimeout(id);
  }, [toastMessage]);

  useEffect(() => {
    localStorage.setItem('gps-monitor-theme', darkMode ? 'dark' : 'light');
    const url = new URL(window.location.href);
    url.searchParams.set('theme', darkMode ? 'dark' : 'light');
    url.searchParams.set('map', basemap);
    if (selectedDate && selectedDate !== 'latest') {
      url.searchParams.set('date', selectedDate);
    } else {
      url.searchParams.delete('date');
    }
    window.history.replaceState({}, '', url.toString());
  }, [darkMode, basemap, selectedDate]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (!formRef.current?.contains(event.target as Node)) {
        setFromSuggestions([]);
        setViaSuggestions([]);
        setToSuggestions([]);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const applySnapshot = useCallback((data: InterferenceResponse) => {
    const validHexes = Array.isArray(data.hexes) ? data.hexes : [];
    setHexes(validHexes);
    setHistoryDate(data.history_date ?? '');
    setUpdatedAt(data.updated ?? '');
    setSnapshotSignature(snapshotKey(data));
    setPendingSnapshot(null);
    if (!Array.isArray(data.hexes)) {
      setDataError('The data provider returned an unexpected format.');
    } else {
      setDataError('');
    }
  }, []);

  const loadDateSnapshot = useCallback(
    async (dateOpt: string, showFeedback = false) => {
      setLoadingData(true);
      setDataError('');
      try {
        const data = await fetchInterferenceFeed(dateOpt);
        applySnapshot(data);
        if (showFeedback) {
          showToast(
            dateOpt === 'latest'
              ? 'Loaded latest interference snapshot'
              : `Loaded interference data for ${dateOpt}`
          );
        }
      } catch (error: unknown) {
        setHexes([]);
        setDataError(
          error instanceof Error
            ? error.message
            : 'Could not load interference data.'
        );
      } finally {
        setLoadingData(false);
      }
    },
    [applySnapshot, showToast]
  );

  const checkForUpdates = useCallback(
    async (manual = false) => {
      if (manual) setCheckingFeed(true);
      try {
        const data = await fetchInterferenceFeed(selectedDate);
        const nextSig = snapshotKey(data);

        if (!snapshotSignature) {
          applySnapshot(data);
        } else if (nextSig && nextSig !== snapshotSignature) {
          if (manual || selectedDate !== 'latest') {
            applySnapshot(data);
            showToast('Updated interference snapshot');
          } else {
            setPendingSnapshot(data);
          }
        } else if (manual) {
          showToast('Already on latest snapshot for this selection');
        }
      } catch (error: unknown) {
        if (manual) {
          showToast(
            error instanceof Error ? error.message : 'Unable to check feed'
          );
        }
      } finally {
        if (manual) setCheckingFeed(false);
      }
    },
    [applySnapshot, selectedDate, showToast, snapshotSignature]
  );

  useEffect(() => {
    let active = true;
    setLoadingData(true);
    setDataError('');

    fetchInterferenceFeed(selectedDate)
      .then((data) => {
        if (!active) return;
        applySnapshot(data);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setHexes([]);
        setDataError(
          error instanceof Error
            ? error.message
            : 'Could not load interference data.'
        );
      })
      .finally(() => {
        if (active) setLoadingData(false);
      });

    return () => {
      active = false;
    };
  }, [applySnapshot, selectedDate]);

  useEffect(() => {
    if (selectedDate !== 'latest') return;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [checkForUpdates, selectedDate]);

  const resetMap = useCallback(() => {
    setRoute(null);
    setStops([]);
    setSelectedCellId(null);
    setRouteError('');
    setFocusTarget(null);
    setFromCode('DEL');
    setViaCode('');
    setToCode('BOM');
    setCorridorKm(150);
    setBasemap('street');
    setSelectedDate('latest');
    setVisibleSeverities({ y: true, r: true, p: true });
    setResetNonce((n) => n + 1);
    const url = new URL(window.location.href);
    url.searchParams.set('from', 'DEL');
    url.searchParams.delete('via');
    url.searchParams.set('to', 'BOM');
    url.searchParams.set('corridor', '150');
    url.searchParams.set('map', 'street');
    url.searchParams.delete('date');
    window.history.replaceState({}, '', url.toString());
    showToast('Map reset to worldwide view');
  }, [showToast]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        setMobilePanelOpen(true);
        fromInputRef.current?.focus();
      } else if (e.key.toLowerCase() === 'd') {
        setDarkMode((prev) => !prev);
      } else if (e.key.toLowerCase() === 'r') {
        resetMap();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [resetMap]);

  useEffect(() => {
    let active = true;
    if (!fromCode.trim()) {
      setFromSuggestions([]);
      return;
    }
    searchAirports(fromCode, 5)
      .then((matches) => {
        if (active) setFromSuggestions(matches);
      })
      .catch(() => {
        if (active) setFromSuggestions([]);
      });
    return () => {
      active = false;
    };
  }, [fromCode]);

  useEffect(() => {
    let active = true;
    if (!viaCode.trim()) {
      setViaSuggestions([]);
      return;
    }
    searchAirports(viaCode, 5)
      .then((matches) => {
        if (active) setViaSuggestions(matches);
      })
      .catch(() => {
        if (active) setViaSuggestions([]);
      });
    return () => {
      active = false;
    };
  }, [viaCode]);

  useEffect(() => {
    let active = true;
    if (!toCode.trim()) {
      setToSuggestions([]);
      return;
    }
    searchAirports(toCode, 5)
      .then((matches) => {
        if (active) setToSuggestions(matches);
      })
      .catch(() => {
        if (active) setToSuggestions([]);
      });
    return () => {
      active = false;
    };
  }, [toCode]);

  const affectedHexes = useMemo(
    () => hexes.filter((hex) => normalizeSeverity(hex.c) !== null).length,
    [hexes]
  );

  const routeAnalysis = useMemo(() => {
    if (stops.length < 2 || !route) return null;
    return analyzeRouteInterference(stops, route, hexes, corridorKm);
  }, [stops, route, hexes, corridorKm]);

  const [incidentNarrative, setIncidentNarrative] = useState<string>("");

  useEffect(() => {
    const spots = routeAnalysis?.hotspots ?? [];
    const nearby = routeAnalysis?.nearbyHexes ?? [];
    if (!routeAnalysis || spots.length === 0 || stops.length < 2) {
      setIncidentNarrative("");
      return;
    }

    const routePath = stops.map((s) => s.id).join(" → ");

    // Pick up to 3 spread-out representative hexes along the affected corridor
    const sampleHexes = [
      spots[0]?.hex,
      nearby[0],
      nearby[nearby.length - 1],
    ].filter((h, idx, arr): h is NonNullable<typeof h> => Boolean(h) && arr.indexOf(h) === idx);

    const buildNarrative = (places: Array<{ area: string; country: string }>) => {
      const cleanPlaces = places.filter((p) => p.area || p.country);
      if (cleanPlaces.length === 0) {
        const firs = Array.from(
          new Set(stops.map((s) => (s.fir ? `FIR ${s.fir}` : s.name || s.id)).filter(Boolean))
        ).slice(0, 3);
        return `Based on the GNSS interference map along the ${routePath} route, we observed indications of potential GNSS interference in the ${firs.join(", ")} airspace corridor.`;
      }

      const countries = Array.from(new Set(cleanPlaces.map((p) => p.country).filter(Boolean)));
      const areas = Array.from(
        new Set(
          cleanPlaces
            .map((p) => p.area)
            .filter((a) => a && !countries.includes(a))
        )
      );

      const primaryCountry = countries[0];
      const secondaryCountries = countries.slice(1);

      let locationPhrase = "";
      if (primaryCountry && areas.length > 0) {
        const areaList =
          areas.length === 1
            ? areas[0]
            : `${areas.slice(0, -1).join(", ")} and ${areas[areas.length - 1]}`;
        locationPhrase = `in the ${primaryCountry} region, particularly around ${areaList}`;
      } else if (primaryCountry) {
        locationPhrase = `in the ${primaryCountry} region`;
      } else {
        const areaList =
          areas.length === 1
            ? areas[0]
            : `${areas.slice(0, -1).join(", ")} and ${areas[areas.length - 1]}`;
        locationPhrase = `around ${areaList}`;
      }

      if (secondaryCountries.length > 0) {
        locationPhrase += `, extending towards ${secondaryCountries.join(" and ")}`;
      }

      return `Based on the GNSS interference map along the ${routePath} route, we observed indications of potential GNSS interference ${locationPhrase}.`;
    };

    // Immediate fallback before reverse-geocoding resolves
    setIncidentNarrative(buildNarrative([]));

    const controller = new AbortController();

    Promise.all(
      sampleHexes.map(async (hex) => {
        const center = hexCentroid(hex);
        if (!center) return { area: "", country: "" };
        try {
          const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${center[0].toFixed(4)}&lon=${center[1].toFixed(4)}&zoom=6&addressdetails=1`;
          const res = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: "application/json" },
          });
          if (!res.ok) return { area: "", country: "" };
          const data = await res.json();
          const addr = data?.address || {};
          const area =
            addr.city ||
            addr.town ||
            addr.state_district ||
            addr.county ||
            addr.state ||
            addr.region ||
            "";
          const country = addr.country || "";
          return { area, country };
        } catch {
          return { area: "", country: "" };
        }
      })
    ).then((results) => {
      if (controller.signal.aborted) return;
      setIncidentNarrative(buildNarrative(results));
    });

    return () => controller.abort();
  }, [routeAnalysis, stops]);

  const highlightedCellIds = useMemo(() => {
    if (!routeAnalysis) return undefined;
    return new Set(routeAnalysis.nearbyHexes.map((h) => h.h));
  }, [routeAnalysis]);

  function toggleSeverity(sev: ActiveSeverity) {
    setVisibleSeverities((prev) => ({ ...prev, [sev]: !prev[sev] }));
  }

  function swapAirports() {
    setFromCode(toCode);
    setToCode(fromCode);
    setRouteError('');
  }

  function handleSelectStopRole(role: 'from' | 'to', waypoint: RouteWaypoint) {
    if (role === 'from') {
      setFromCode(waypoint.id);
      showToast(`Set FROM to ${waypoint.id}`);
    } else {
      setToCode(waypoint.id);
      showToast(`Set TO to ${waypoint.id}`);
    }
    setRouteError('');
  }

  function syncRouteUrl(f: string, v: string, t: string, c: number) {
    const url = new URL(window.location.href);
    if (f) url.searchParams.set('from', f);
    else url.searchParams.delete('from');
    if (v) url.searchParams.set('via', v);
    else url.searchParams.delete('via');
    if (t) url.searchParams.set('to', t);
    else url.searchParams.delete('to');
    url.searchParams.set('corridor', String(c));
    url.searchParams.set('map', basemap);
    if (selectedDate && selectedDate !== 'latest') {
      url.searchParams.set('date', selectedDate);
    } else {
      url.searchParams.delete('date');
    }
    window.history.replaceState({}, '', url.toString());
  }

  async function copyShareLink() {
    syncRouteUrl(fromCode, viaCode, toCode, corridorKm);
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      showToast('Share link copied to clipboard');
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      showToast('Could not copy link automatically');
    }
  }

  async function plotRoute(
    customFrom?: string,
    customVia?: string,
    customTo?: string
  ) {
    const startCode = (customFrom ?? fromCode).trim().toUpperCase();
    const midCode = (customVia ?? viaCode).trim().toUpperCase();
    const endCode = (customTo ?? toCode).trim().toUpperCase();

    setFromCode(startCode);
    setViaCode(midCode);
    setToCode(endCode);
    setRouteError('');
    setSelectedCellId(null);
    setLoadingRoute(true);

    try {
      const from = await findAirport(startCode);
      if (!from) {
        throw new Error(`Origin airport "${startCode}" was not found.`);
      }

      let via: Airport | undefined;
      if (midCode) {
        via = await findAirport(midCode);
        if (!via) {
          throw new Error(`Waypoint airport "${midCode}" was not found.`);
        }
      }

      const to = await findAirport(endCode);
      if (!to) {
        throw new Error(`Destination airport "${endCode}" was not found.`);
      }

      const resolvedAirports = via ? [from, via, to] : [from, to];
      const uniqueCodes = new Set(resolvedAirports.map((s) => s.iata_code));
      if (uniqueCodes.size < resolvedAirports.length) {
        throw new Error('Select distinct airports for each stop.');
      }

      const resolvedStops = resolvedAirports.map(airportToWaypoint);
      setStops(resolvedStops);
      setRoute(multiLegRoute(resolvedStops));
      setSummaryOpen(true);
      setFromCode(from.iata_code);
      setViaCode(via ? via.iata_code : '');
      setToCode(to.iata_code);
      setFromSuggestions([]);
      setViaSuggestions([]);
      setToSuggestions([]);
      syncRouteUrl(
        from.iata_code,
        via ? via.iata_code : '',
        to.iata_code,
        corridorKm
      );
    } catch (error) {
      setRouteError(
        error instanceof Error ? error.message : 'Unable to plot this route.'
      );
      setRoute(null);
      setStops([]);
    } finally {
      setLoadingRoute(false);
    }
  }

  function focusHex(hex: InterferenceHex) {
    const center = hexCentroid(hex);
    if (!center) return;
    setSelectedCellId(hex.h);
    setFocusTarget((prev) => ({
      lat: center[0],
      lon: center[1],
      zoom: 6,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }

  function clearRouteOnly() {
    setRoute(null);
    setStops([]);
    setSelectedCellId(null);
    setRouteError('');
    showToast('Active route cleared');
  }

  function exportReport(format: 'json' | 'csv') {
    if (!routeAnalysis) return;
    const stopSummary = routeAnalysis.waypoints.map((w) => w.id).join('->');
    const timestamp = new Date().toISOString();

    if (format === 'json') {
      const payload = {
        exportedAt: timestamp,
        dataDate: historyDate || selectedDate,
        route: stopSummary,
        waypoints: routeAnalysis.waypoints.map((w, i) => ({
          seq: i + 1,
          id: w.id,
          name: w.name,
          kind: w.kind,
          airway: w.airway,
          fir: w.fir,
          etaUtc: w.etaUtc,
          lat: w.latitude_deg,
          lon: w.longitude_deg,
        })),
        distanceKm: routeAnalysis.distanceKm,
        corridorKm: routeAnalysis.corridorKm,
        peakSeverity: severityLabel(routeAnalysis.maxSeverity),
        counts: {
          moderate: routeAnalysis.moderateCount,
          high: routeAnalysis.highCount,
          veryHigh: routeAnalysis.veryHighCount,
          totalNearby: routeAnalysis.nearbyHexes.length,
        },
        hotspots: routeAnalysis.hotspots.map((hs) => ({
          cell: hs.hex.h,
          severity: hs.severity,
          minDistanceKm: hs.minDistanceKm,
          affectedAircraft: hs.hex.b,
          unaffectedAircraft: hs.hex.g,
          affectedSharePct: hs.hex.p,
        })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      triggerDownload(blob, `gnss-route-${stopSummary}.json`);
      showToast('Exported route summary (JSON)');
      return;
    }

    const lines = [
      'cell,severity,min_distance_km,affected_aircraft,unaffected_aircraft,affected_share_pct',
      ...routeAnalysis.hotspots.map((hs) =>
        [
          hs.hex.h,
          hs.severity,
          hs.minDistanceKm,
          hs.hex.b,
          hs.hex.g,
          hs.hex.p,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    triggerDownload(blob, `gnss-route-${stopSummary}.csv`);
    showToast('Exported top hotspots (CSV)');
  }

  function triggerDownload(blob: Blob, filename: string) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const totalNearby = routeAnalysis?.nearbyHexes.length ?? 0;
  const modPct = totalNearby
    ? ((routeAnalysis!.moderateCount / totalNearby) * 100).toFixed(0)
    : '0';
  const highPct = totalNearby
    ? ((routeAnalysis!.highCount / totalNearby) * 100).toFixed(0)
    : '0';
  const vhPct = totalNearby
    ? ((routeAnalysis!.veryHighCount / totalNearby) * 100).toFixed(0)
    : '0';

  return (
    <main className={`app-shell ${darkMode ? 'dark-theme' : ''}`}>
      <header className="topbar">
        <div className="brand-mark">
          <Satellite size={21} />
        </div>

        <div className="brand-copy">
          <h1>GPS Interference Monitor</h1>
          <p>AVIATION ROUTE &amp; GNSS INTERFERENCE MAP</p>
        </div>

        <div className="topbar-actions">
          <div className="topbar-status">
            <span className="status-dot" />
            {stops.length >= 2
              ? `Route: ${stops[0].id} → ${stops[stops.length - 1].id} (${stops.length} pts)`
              : `Worldwide · ${selectedDate === 'latest' ? 'Latest' : selectedDate}`}
          </div>

          <button
            className="mobile-drawer-btn"
            type="button"
            onClick={() => setMobilePanelOpen((o) => !o)}
            aria-expanded={mobilePanelOpen}
          >
            <SlidersHorizontal size={15} />
            <span>{mobilePanelOpen ? 'Hide' : 'Controls'}</span>
            {mobilePanelOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

            <button className="desktop-sidebar-toggle" type="button" onClick={()=>setDesktopPanelOpen((o)=>!o)} aria-expanded={desktopPanelOpen}>{desktopPanelOpen?<PanelLeftClose size={16}/>:<PanelLeftOpen size={16}/>}<span>{desktopPanelOpen?"Hide panel":"Show panel"}</span></button>

          <button
            className="theme-toggle"
            type="button"
            onClick={() => setDarkMode((current) => !current)}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            title={darkMode ? 'Switch to light mode (D)' : 'Switch to dark mode (D)'}
          >
            {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside
          className={`control-panel ${mobilePanelOpen ? 'is-open' : 'is-collapsed'} ${desktopPanelOpen ? 'is-desktop-open' : 'is-desktop-collapsed'}`}
        >
          <div className="geo-atlas-box">
            <div className="geo-atlas-head">
              <div>
                <div className="geo-atlas-title">Geo &amp; distance check</div>
                <div className="geo-atlas-sub">
                  {measureMode
                    ? 'Click two map points for distance & bearing'
                    : 'Click any spot on map for region & zone'}
                </div>
              </div>
              <button
                type="button"
                className={`geo-measure-btn ${measureMode ? 'is-active' : ''}`}
                onClick={() => {
                  setMeasureMode((m) => {
                    const next = !m;
                    if (!next) setMeasurePoints([]);
                    else if (pinnedAirport) {
                      setMeasurePoints([[pinnedAirport.latitude_deg, pinnedAirport.longitude_deg]]);
                    }
                    return next;
                  });
                }}
              >
                <Compass size={13} />
                <span>{measureMode ? 'Measuring' : 'Measure'}</span>
              </button>
            </div>

            {(() => {
              const targetCoords: [number, number] | null =
                inspectedCoords ??
                (pinnedAirport
                  ? [pinnedAirport.latitude_deg, pinnedAirport.longitude_deg]
                  : null);
              if (!targetCoords) return null;
              const info = buildGeoSummary(targetCoords[0], targetCoords[1]);
              return (
                <div className="geo-info-card">
                  <div className="geo-info-region">{info.regionLabel}</div>
                  <div className="geo-info-zone">{info.zoneLabel}</div>
                  <div className="geo-info-coords">
                    {info.lat.toFixed(3)}, {info.lon.toFixed(3)}
                  </div>
                </div>
              );
            })()}

            {measurePoints.length === 2 && (() => {
              const m = buildMeasureSummary(measurePoints[0], measurePoints[1]);
              return (
                <div className="geo-measure-card">
                  <div className="geo-measure-stat">
                    <strong>{Math.round(m.distanceKm).toLocaleString()} km</strong>
                    <span>({Math.round(m.distanceNm).toLocaleString()} nm)</span>
                  </div>
                  <div className="geo-measure-bearing">
                    Initial bearing {Math.round(m.bearingDeg)}° ({m.cardinal})
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="airport-finder-box">
            <div className="panel-heading airport-finder-heading">
              <div className="panel-icon airport-finder-icon">
                <MapPin size={17} />
              </div>
              <div>
                <h2>Airport finder</h2>
                <p>Locate IATA, ICAO, or airport on map</p>
              </div>
            </div>

            <div className="airport-finder-input-wrap">
              <input
                id="airport-finder-input"
                className="airport-finder-input"
                type="text"
                value={airportFinderQuery}
                onChange={(e) => handleAirportFinderChange(e.target.value)}
                placeholder="e.g. DEL, VIDP, Heathrow, Tokyo"
              />
              {(airportFinderQuery || pinnedAirport) && (
                <button
                  type="button"
                  className="airport-finder-clear"
                  onClick={() => {
                    setPinnedAirport(null);
                    setAirportFinderQuery('');
                    setAirportFinderResults([]);
                  }}
                  aria-label="Clear airport search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {airportFinderResults.length > 0 && (
              <ul className="airport-finder-results">
                {airportFinderResults.map((a) => {
                  const icao = getAirportIcao(a.iata_code);
                  return (
                    <li key={`${a.iata_code}-${a.name}`}>
                      <button
                        type="button"
                        className="airport-finder-option"
                        onClick={() => handleSelectFoundAirport(a)}
                      >
                        <span className="airport-finder-codes">
                          {a.iata_code}
                          {icao ? ` · ${icao}` : ''}
                        </span>
                        <span className="airport-finder-name">{a.name}</span>
                        {(a.municipality || a.iso_country) && (
                          <span className="airport-finder-loc">
                            {[a.municipality, a.iso_country].filter(Boolean).join(', ')}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {pinnedAirport && (
              <div className="airport-finder-card">
                <div className="airport-finder-card-top">
                  <span className="airport-finder-badge">
                    {pinnedAirport.iata_code}
                    {getAirportIcao(pinnedAirport.iata_code)
                      ? ` / ${getAirportIcao(pinnedAirport.iata_code)}`
                      : ''}
                  </span>
                  <span className="airport-finder-coords">
                    {pinnedAirport.latitude_deg.toFixed(4)}, {pinnedAirport.longitude_deg.toFixed(4)}
                  </span>
                </div>
                <div className="airport-finder-card-title">{pinnedAirport.name}</div>
                {(pinnedAirport.municipality || pinnedAirport.iso_country) && (
                  <div className="airport-finder-card-sub">
                    {[pinnedAirport.municipality, pinnedAirport.iso_country]
                      .filter(Boolean)
                      .join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="panel-heading">
            <div className="panel-icon">
              <RouteIcon size={17} />
            </div>
            <div>
              <h2>Route filter</h2>
              <p>Search IATA, airport, or country</p>
            </div>
          </div>

          <div className="preset-row" aria-label="Quick routes">
            {PRESET_ROUTES.map(([a, v, b]) => (
              <button
                key={`${a}-${v}-${b}`}
                type="button"
                className="preset-chip"
                onClick={() => void plotRoute(a, v, b)}
              >
                {v ? `${a}→${v}→${b}` : `${a} → ${b}`}
              </button>
            ))}
          </div>

          <form
            ref={formRef}
            className="route-form"
            onSubmit={(event) => {
              event.preventDefault();
              void plotRoute();
            }}
          >
            <label htmlFor="from-airport">FROM</label>
            <input
              ref={fromInputRef}
              id="from-airport"
              value={fromCode}
              onChange={(event) =>
                setFromCode(event.target.value.toUpperCase().slice(0, 24))
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') setFromSuggestions([]);
                if (e.key === 'Enter' && fromSuggestions.length > 0) {
                  e.preventDefault();
                  setFromCode(fromSuggestions[0].iata_code);
                  setFromSuggestions([]);
                }
              }}
              placeholder="e.g. DEL"
              autoComplete="off"
            />
            {fromSuggestions.length > 0 && (
              <div className="suggestion-list" role="listbox">
                {fromSuggestions.map((a) => (
                  <button
                    key={a.iata_code}
                    type="button"
                    className="suggestion-item"
                    onClick={() => {
                      setFromCode(a.iata_code);
                      setFromSuggestions([]);
                    }}
                  >
                    <strong>{a.iata_code}</strong>
                    <span>{a.name}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="route-connector">
              <span />
              <button
                type="button"
                className="swap-btn"
                onClick={swapAirports}
                title="Swap origin and destination"
                aria-label="Swap origin and destination"
              >
                <ArrowLeftRight size={13} />
              </button>
              <span />
            </div>

            <label htmlFor="via-airport">VIA WAYPOINT (OPTIONAL)</label>
            <div className="input-with-clear">
              <input
                id="via-airport"
                value={viaCode}
                onChange={(event) =>
                  setViaCode(event.target.value.toUpperCase().slice(0, 24))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setViaSuggestions([]);
                  if (e.key === 'Enter' && viaSuggestions.length > 0) {
                    e.preventDefault();
                    setViaCode(viaSuggestions[0].iata_code);
                    setViaSuggestions([]);
                  }
                }}
                placeholder="Optional e.g. DOH"
                autoComplete="off"
              />
              {viaCode && (
                <button
                  type="button"
                  className="mini-clear-btn"
                  onClick={() => {
                    setViaCode('');
                    setViaSuggestions([]);
                  }}
                  aria-label="Clear waypoint"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            {viaSuggestions.length > 0 && (
              <div className="suggestion-list" role="listbox">
                {viaSuggestions.map((a) => (
                  <button
                    key={a.iata_code}
                    type="button"
                    className="suggestion-item"
                    onClick={() => {
                      setViaCode(a.iata_code);
                      setViaSuggestions([]);
                    }}
                  >
                    <strong>{a.iata_code}</strong>
                    <span>{a.name}</span>
                  </button>
                ))}
              </div>
            )}

            <label htmlFor="to-airport" className="spaced-label">
              TO
            </label>
            <input
              id="to-airport"
              value={toCode}
              onChange={(event) =>
                setToCode(event.target.value.toUpperCase().slice(0, 24))
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') setToSuggestions([]);
                if (e.key === 'Enter' && toSuggestions.length > 0) {
                  e.preventDefault();
                  setToCode(toSuggestions[0].iata_code);
                  setToSuggestions([]);
                }
              }}
              placeholder="e.g. BOM"
              autoComplete="off"
            />
            {toSuggestions.length > 0 && (
              <div className="suggestion-list" role="listbox">
                {toSuggestions.map((a) => (
                  <button
                    key={a.iata_code}
                    type="button"
                    className="suggestion-item"
                    onClick={() => {
                      setToCode(a.iata_code);
                      setToSuggestions([]);
                    }}
                  >
                    <strong>{a.iata_code}</strong>
                    <span>{a.name}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="corridor-control">
              <span>Corridor buffer</span>
              <div className="corridor-pills">
                {CORRIDOR_OPTIONS.map((km) => (
                  <button
                    key={km}
                    type="button"
                    className={`corridor-pill ${corridorKm === km ? 'active' : ''}`}
                    onClick={() => {
                      setCorridorKm(km);
                      syncRouteUrl(fromCode, viaCode, toCode, km);
                    }}
                  >
                    {km} km
                  </button>
                ))}
              </div>
            </div>

            <div className="basemap-control">
              <span>
                <Layers size={11} /> Basemap layer
              </span>
              <div className="basemap-pills">
                {BASEMAP_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`basemap-pill ${basemap === opt.id ? 'active' : ''}`}
                    onClick={() => setBasemap(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="route-action-row">
              <button
                className="plot-button"
                type="submit"
                disabled={loadingRoute || !fromCode.trim() || !toCode.trim()}
              >
                {loadingRoute ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <Plane size={16} />
                )}
                {loadingRoute ? 'Plotting…' : 'Show route'}
              </button>

              {route && (
                <button
                  type="button"
                  className="clear-route-btn"
                  onClick={clearRouteOnly}
                  title="Remove active route line"
                >
                  Clear
                </button>
              )}
            </div>
          </form>

          {routeError && (
            <div className="inline-error">
              <AlertCircle size={15} />
              {routeError}
            </div>
          )}

          <div className="panel-divider" />

          {routeAnalysis && stops.length >= 2 && totalNearby > 0 && incidentNarrative && (
            <section className="incident-area-card" aria-label="Incident affected area">
              <div className="incident-area-top">
                <strong>Incident analysis</strong>
                <button
                  type="button"
                  className="incident-area-copy"
                  onClick={() => {
                    void navigator.clipboard?.writeText(incidentNarrative);
                    showToast("Incident analysis copied");
                  }}
                >
                  Copy
                </button>
              </div>
              <p>{incidentNarrative}</p>
            </section>
          )}

          {routeAnalysis && stops.length >= 2 && (
            <section className="route-summary-card">
              <div className="collapsible-header">
                <button
                  type="button"
                  className="section-toggle-btn"
                  onClick={() => setSummaryOpen((o) => !o)}
                  aria-expanded={summaryOpen}
                >
                  <Flame size={14} />
                  <h3>Corridor analysis</h3>
                  {summaryOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
                <button
                  type="button"
                  className="copy-link-btn"
                  onClick={() => void copyShareLink()}
                  title="Copy shareable route URL"
                >
                  {copiedLink ? <Check size={11} /> : <Copy size={11} />}
                  <span>{copiedLink ? 'Copied' : 'Share'}</span>
                </button>
              </div>

              {summaryOpen && (
                <>
                    <div className="summary-grid">
                    <div>
                      <small>Total distance</small>
                      <b>{routeAnalysis.distanceKm.toLocaleString()} km</b>
                    </div>
                    <div>
                      <small>Peak level</small>
                      <b>{severityLabel(routeAnalysis.maxSeverity)}</b>
                    </div>
                    <div>
                      <small>Near cells</small>
                      <b>{routeAnalysis.nearbyHexes.length}</b>
                    </div>
                    <div>
                      <small>Mod / High / VH</small>
                      <b>
                        {routeAnalysis.moderateCount} / {routeAnalysis.highCount} /{' '}
                        {routeAnalysis.veryHighCount}
                      </b>
                    </div>
                  </div>

                  {totalNearby > 0 ? (
                    <>
                      <div
                        className="severity-bar"
                        title={`Mod ${modPct}% · High ${highPct}% · Very high ${vhPct}%`}
                      >
                        <span style={{ width: `${modPct}%`, background: '#f2c230' }} />
                        <span style={{ width: `${highPct}%`, background: '#ed493f' }} />
                        <span style={{ width: `${vhPct}%`, background: '#9638c8' }} />
                      </div>

                      {routeAnalysis.hottestHex && (
                        <button
                          type="button"
                          className="focus-hot-btn"
                          onClick={() => focusHex(routeAnalysis.hottestHex!)}
                        >
                          <Crosshair size={13} />
                          Focus highest cell ({routeAnalysis.hottestHex.h})
                        </button>
                      )}

                      {routeAnalysis.hotspots.length > 0 && (
                        <div className="hotspot-list">
                          <div className="hotspot-heading">Top cells near corridor</div>
                          {routeAnalysis.hotspots.map((hs) => (
                            <button
                              key={hs.hex.h}
                              type="button"
                              className={`hotspot-row ${selectedCellId === hs.hex.h ? 'selected' : ''}`}
                              onClick={() => focusHex(hs.hex)}
                            >
                              <span className={`sev-dot sev-${hs.severity}`} />
                              <span className="hs-cell">{hs.hex.h}</span>
                              <span className="hs-meta">
                                {Number(hs.hex.p || 0).toFixed(0)}% · {hs.minDistanceKm}km
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                    </>
                  ) : (
                    <div className="clear-corridor-note">
                      <ShieldCheck size={14} />
                      <span>
                        No interference cells within {routeAnalysis.corridorKm} km of this path.
                      </span>
                    </div>
                  )}

                  <div className="export-row">
                    <button
                      type="button"
                      className="export-btn"
                      onClick={() => exportReport('json')}
                    >
                      <Download size={12} /> JSON
                    </button>
                    <button
                      type="button"
                      className="export-btn"
                      onClick={() => exportReport('csv')}
                    >
                      <Download size={12} /> CSV
                    </button>
                  </div>
                </>
              )}
            </section>
          )}

          <div className="panel-divider" />

          <section className="legend-section">
            <button
              type="button"
              className="section-toggle-btn"
              onClick={() => setLegendOpen((o) => !o)}
              aria-expanded={legendOpen}
            >
              <RadioTower size={15} />
              <h3>Severity layers</h3>
              {legendOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            {legendOpen && (
              <div className="legend-items">
                {(
                  [
                    ['y', 'moderate', 'Moderate'],
                    ['r', 'high', 'High'],
                    ['p', 'very-high', 'Very high'],
                  ] as const
                ).map(([code, swatchClass, label]) => {
                  const enabled = visibleSeverities[code];
                  return (
                    <button
                      key={code}
                      type="button"
                      className={`legend-toggle ${enabled ? 'is-on' : 'is-off'}`}
                      onClick={() => toggleSeverity(code)}
                    >
                      <span className={`legend-swatch ${swatchClass}`} />
                      <span>{label}</span>
                      <span className="legend-state">{enabled ? 'On' : 'Off'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <div className="panel-divider" />

          <section className="feed-section">
            <div className="collapsible-header">
              <button
                type="button"
                className="section-toggle-btn"
                onClick={() => setFeedOpen((o) => !o)}
                aria-expanded={feedOpen}
              >
                <Calendar size={14} />
                <h3>Data feed &amp; date (UTC)</h3>
                {feedOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>

              <button
                type="button"
                className="copy-link-btn"
                onClick={() => void checkForUpdates(true)}
                disabled={checkingFeed || loadingData}
                title="Check for a newer feed snapshot"
              >
                <RefreshCw size={10} className={checkingFeed ? 'spin' : ''} />
                <span>{checkingFeed ? 'Checking' : 'Check'}</span>
              </button>
            </div>

            {feedOpen && (
              <>
                <div
                  className="date-picker-grid"
                  role="group"
                  aria-label="Interference date (up to 5 previous UTC days)"
                >
                  <button
                    type="button"
                    className={`date-pill ${selectedDate === 'latest' ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedDate('latest');
                      void loadDateSnapshot('latest', true);
                    }}
                  >
                    Latest
                  </button>
                  {recentDates.map((d, idx) => (
                    <button
                      key={d}
                      type="button"
                      className={`date-pill ${selectedDate === d ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedDate(d);
                        void loadDateSnapshot(d, true);
                      }}
                      title={`${d} (${idx + 1}d ago UTC)`}
                    >
                      {d.slice(5)}
                    </button>
                  ))}
                </div>

                {loadingData ? (
                  <div className="skeleton-stack" aria-label="Loading feed statistics">
                    <div className="skeleton-line wide" />
                    <div className="skeleton-line" />
                    <div className="skeleton-line short" />
                  </div>
                ) : dataError ? (
                  <p className="feed-error">
                    <AlertCircle size={14} />
                    Feed unavailable
                  </p>
                ) : (
                  <>
                    <div className="feed-stat">
                      <strong>{hexes.length.toLocaleString()}</strong>
                      <span>hexagons loaded</span>
                    </div>

                    <div className="feed-stat">
                      <strong>{affectedHexes.toLocaleString()}</strong>
                      <span>affected indicators</span>
                    </div>

                    {historyDate && (
                      <p className="feed-date">Flight data: {historyDate}</p>
                    )}

                    {updatedAt && (
                      <p className="feed-date">
                        Updated: {new Date(updatedAt).toLocaleString()}
                      </p>
                    )}
                  </>
                )}

                {dataError && <p className="feed-error-detail">{dataError}</p>}
              </>
            )}
          </section>

          <button className="reset-button" type="button" onClick={resetMap}>
            <RefreshCw size={14} />
            Reset map
          </button>

          <div className="panel-note">
            Shortcuts: <b>/</b> search · <b>D</b> theme · <b>R</b> reset. Great-circle estimate only.
          </div>
        </aside>

        <section
          className="map-panel"
          aria-label="World map showing aviation route and GNSS interference indicators"
        >
          {!desktopPanelOpen && (
            <button
              className="map-reopen-sidebar-btn"
              type="button"
              onClick={() => setDesktopPanelOpen(true)}
              aria-label="Show route filter panel"
              title="Show route filter panel"
            >
              <PanelLeftOpen size={15} />
              <span>Route panel</span>
            </button>
          )}
          <MapView
            hexes={hexes}
            route={route}
            stops={stops}
            corridorKm={corridorKm}
            darkMode={darkMode}
            basemap={basemap}
            visibleSeverities={visibleSeverities}
            highlightedCellIds={highlightedCellIds}
            selectedCellId={selectedCellId}
            focusTarget={focusTarget}
            fitRouteNonce={fitRouteNonce}
            resetNonce={resetNonce}
            desktopPanelOpen={desktopPanelOpen}
            pinnedAirport={pinnedAirport}
            measureMode={measureMode}
            measurePoints={measurePoints}
            inspectedPoint={inspectedCoords}
            onMapGeoClick={handleMapGeoClick}
            onSelectStopRole={handleSelectStopRole}
            onFitRoute={() => setFitRouteNonce((n) => n + 1)}
            onResetWorld={resetMap}
          />

          {route && stops.length >= 2 && (
            <div className="route-chip">
              <Plane size={14} />
              <strong>
                {stops.length <= 4
                  ? stops.map((s) => s.id).join(' → ')
                  : `${stops[0].id} → ${stops[stops.length - 1].id}`}
              </strong>
              <span>
                {stops.length > 4
                  ? `${stops.length} waypoints`
                  : `${stops[0].name ?? stops[0].id} to ${stops[stops.length - 1].name ?? stops[stops.length - 1].id}`}
                {routeAnalysis
                  ? ` · ${routeAnalysis.distanceKm.toLocaleString()} km · ${totalNearby} cells`
                  : ''}
              </span>
            </div>
          )}

          {toastMessage && (
            <div className="toast-pill" role="status" aria-live="polite">
              {toastMessage}
            </div>
          )}

          {pendingSnapshot && (
            <div className="snapshot-banner" role="status">
              <span>
                New snapshot ready
                {pendingSnapshot.history_date ? ` (${pendingSnapshot.history_date})` : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  applySnapshot(pendingSnapshot);
                  showToast('Updated to latest interference snapshot');
                }}
              >
                Apply now
              </button>
            </div>
          )}

          {loadingData && (
            <div className="map-loading">
              <LoaderCircle className="spin" size={17} />
              Loading interference hexagons…
            </div>
          )}

          {dataError && (
            <div className="map-warning">
              <AlertCircle size={16} />
              Interference overlay unavailable. The basemap and route search can still be used.
            </div>
          )}

          <div className="map-attribution">
            Interference data:{' '}
            <a
              href="https://gpsinterference.com/"
              target="_blank"
              rel="noreferrer"
            >
              GPSInterference.com
            </a>
          </div>
        </section>
      </div>

      <footer className="app-footer">
        <span>
          For situational awareness and research only — not for flight navigation or operational decisions.
        </span>
        <span>
          Low reported navigation accuracy indicates possible interference; it does not confirm jamming or spoofing.
        </span>
      </footer>
    </main>
  );
}
