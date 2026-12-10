export type ActiveSeverity = 'y' | 'r' | 'p';

export interface Airport {
  iata_code: string;
  name: string;
  latitude_deg: number;
  longitude_deg: number;
  iso_country?: string;
  municipality?: string;
}

export interface RouteWaypoint {
  id: string;
  name?: string;
  latitude_deg: number;
  longitude_deg: number;
  kind: 'airport' | 'fix' | 'coord';
  airway?: string;
  fir?: string;
  etaUtc?: string;
}

export interface InterferenceHex {
  h: string;
  c?: string | null;
  b?: number | null;
  g?: number | null;
  p?: number | null;
  poly: [number, number][];
}

export interface InterferenceResponse {
  history_date?: string;
  updated?: string;
  hexes?: InterferenceHex[];
}
