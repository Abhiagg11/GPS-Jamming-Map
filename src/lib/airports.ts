import type { Airport } from './types';

let cachedAirports: Airport[] | null = null;
const icaoByIata = new Map<string, string>();
let loadingPromise: Promise<Airport[]> | null = null;

function normalizeAirport(raw: Record<string, unknown>): Airport | null {
  const iata = String(raw.iata_code ?? raw.iata ?? '').trim().toUpperCase();
  const name = String(raw.name ?? '').trim();
  const lat = Number(raw.latitude_deg ?? raw.lat);
  const lon = Number(raw.longitude_deg ?? raw.lon);

  if (!iata || !name || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }

  return {
    iata_code: iata,
    name,
    latitude_deg: lat,
    longitude_deg: lon,
    iso_country:
      typeof raw.iso_country === 'string'
        ? raw.iso_country.trim().toUpperCase()
        : typeof raw.country === 'string'
          ? raw.country.trim().toUpperCase()
          : undefined,
    municipality:
      typeof raw.municipality === 'string'
        ? raw.municipality.trim()
        : typeof raw.city === 'string'
          ? raw.city.trim()
          : undefined,
  };
}

function getBaseUrl(): string {
  const metaEnv = (import.meta as unknown as { env?: { BASE_URL?: string } })
    .env;
  return metaEnv?.BASE_URL || '/';
}

async function loadAirports(): Promise<Airport[]> {
  if (cachedAirports) return cachedAirports;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const base = getBaseUrl();
    const candidates = [
      `${base}airports.json`,
      '/airports.json',
      'https://raw.githubusercontent.com/mwgg/Airports/master/airports.json',
    ];

    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const data = (await res.json()) as unknown;

        const list: Airport[] = [];
        if (Array.isArray(data)) {
          for (const item of data) {
            if (item && typeof item === 'object') {
              const norm = normalizeAirport(item as Record<string, unknown>);
              if (norm) list.push(norm);
            }
          }
        } else if (data && typeof data === 'object') {
          for (const [key, val] of Object.entries(
            data as Record<string, unknown>
          )) {
            if (val && typeof val === 'object') {
              const rec = val as Record<string, unknown>;
              const norm = normalizeAirport({
                iata_code: rec.iata_code ?? rec.iata ?? key,
                ...rec,
              });
              if (norm) list.push(norm);
            }
          }
        }

        if (list.length > 0) {
          cachedAirports = list;
          return list;
        }
      } catch {
        // Try next source
      }
    }

    cachedAirports = [];
    return [];
  })().finally(() => {
    loadingPromise = null;
  });

  return loadingPromise;
}

export async function findAirport(
  codeOrName: string
): Promise<Airport | undefined> {
  const query = codeOrName.trim().toUpperCase();
  if (!query) return undefined;

  const airports = await loadAirports();
  const exactIata = airports.find((a) => a.iata_code === query);
  if (exactIata) return exactIata;

  const lower = query.toLowerCase();
  return airports.find(
    (a) =>
      a.name.toLowerCase() === lower ||
      (a.municipality ?? '').toLowerCase() === lower
  );
}

export async function searchAirports(
  query: string,
  limit = 5
): Promise<Airport[]> {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];

  const airports = await loadAirports();

  const scored = airports
    .map((a) => {
      const iata = a.iata_code.toLowerCase();
        const icao = (icaoByIata.get(a.iata_code) ?? '').toLowerCase();
      const name = a.name.toLowerCase();
      const city = (a.municipality ?? '').toLowerCase();
      const country = (a.iso_country ?? '').toLowerCase();

      let score = 0;
      if (iata === trimmed || icao === trimmed) score = 100;
        else if (iata.startsWith(trimmed) || icao.startsWith(trimmed)) score = 80;
      else if (name.startsWith(trimmed)) score = 60;
      else if (city.startsWith(trimmed)) score = 50;
      else if (
        name.includes(trimmed) ||
        city.includes(trimmed) ||
        country.includes(trimmed)
      ) {
        score = 30;
      }

      return { airport: a, score };
    })
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || a.airport.iata_code.localeCompare(b.airport.iata_code)
    )
    .slice(0, limit)
    .map((entry) => entry.airport);

  return scored;
}

export function getAirportIcao(iataCode: string): string | undefined {
  return icaoByIata.get(iataCode.trim().toUpperCase());
}
