import { findAirport } from './airports';
import type { RouteWaypoint } from './types';

export interface ParseWaypointsResult {
  waypoints: RouteWaypoint[];
  unresolved: string[];
}

export async function parseWaypointInput(
  rawInput: string
): Promise<ParseWaypointsResult> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { waypoints: [], unresolved: [] };
  }

  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error('JSON input must be an array of waypoints.');
    }
    const waypoints: RouteWaypoint[] = [];
    const unresolved: string[] = [];

    for (let i = 0; i < parsed.length; i += 1) {
      const item = parsed[i] as Record<string, unknown>;
      const id = String(item.id ?? item.code ?? `WPT${i + 1}`)
        .trim()
        .toUpperCase();
      const lat = Number(item.lat ?? item.latitude_deg);
      const lon = Number(item.lon ?? item.longitude_deg);

      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        waypoints.push({
          id,
          name: typeof item.name === 'string' ? item.name : id,
          latitude_deg: lat,
          longitude_deg: lon,
          kind:
            item.kind === 'airport' || item.kind === 'coord'
              ? item.kind
              : 'fix',
          airway: typeof item.airway === 'string' ? item.airway : undefined,
          fir: typeof item.fir === 'string' ? item.fir : undefined,
          etaUtc:
            typeof item.etaUtc === 'string'
              ? item.etaUtc
              : typeof item.eta === 'string'
                ? item.eta
                : undefined,
        });
      } else {
        unresolved.push(id);
      }
    }

    return { waypoints, unresolved };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const waypoints: RouteWaypoint[] = [];
  const unresolved: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const parts = lines[i]
      .split(/[,\t]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (
      parts.length >= 3 &&
      !Number.isNaN(Number(parts[1])) &&
      !Number.isNaN(Number(parts[2]))
    ) {
      const id = parts[0].toUpperCase();
      const lat = Number(parts[1]);
      const lon = Number(parts[2]);
      const airway = parts[3]?.toUpperCase();
      const fir = parts[4]?.toUpperCase();
      const etaUtc = parts[5];

      const airport = await findAirport(id);
      waypoints.push({
        id,
        name: airport?.name ?? id,
        latitude_deg: lat,
        longitude_deg: lon,
        kind: airport ? 'airport' : 'coord',
        airway,
        fir,
        etaUtc,
      });
      continue;
    }

    const code = parts[0].toUpperCase();
    const airport = await findAirport(code);
    if (airport) {
      waypoints.push({
        id: airport.iata_code,
        name: airport.name,
        latitude_deg: airport.latitude_deg,
        longitude_deg: airport.longitude_deg,
        kind: 'airport',
        airway: parts[1]?.toUpperCase(),
        fir: parts[2]?.toUpperCase(),
        etaUtc: parts[3],
      });
      continue;
    }

    unresolved.push(code);
  }

  return { waypoints, unresolved };
}
