import { greatCirclePoints, haversineKm, initialBearingDeg } from './route';

export interface GeoSummary {
  lat: number;
  lon: number;
  zoneLabel: string;
  regionLabel: string;
}

export interface MeasureSummary {
  distanceKm: number;
  distanceNm: number;
  bearingDeg: number;
  cardinal: string;
  arcPoints: [number, number][];
}

export function describeLatitudeZone(lat: number): string {
  const absLat = Math.abs(lat);
  const hemi = lat >= 0 ? 'Northern Hemisphere' : 'Southern Hemisphere';

  if (absLat < 10) return `Equatorial belt · ${hemi}`;
  if (absLat < 23.5) return `Tropical zone · ${hemi}`;
  if (absLat < 35) return `Subtropical belt · ${hemi}`;
  if (absLat < 60) return `Mid-latitudes · ${hemi}`;
  if (absLat < 66.5) return `Subpolar zone · ${hemi}`;
  return `Polar circle zone · ${hemi}`;
}

export function describeBroadRegion(lat: number, lon: number): string {
  if (lat >= 5 && lat <= 37 && lon >= 66 && lon <= 98) {
    if (lat >= 23 && lon >= 68 && lon <= 89) return 'Northern & Central Indian plains / Indo-Gangetic belt';
    if (lat < 23 && lon >= 72 && lon <= 85) return 'Peninsular India & Deccan / coastal corridors';
    if (lon > 89) return 'Northeast India & eastern bay margin';
    return 'Western South Asia & Arabian Sea margin';
  }
  if (lat >= 12 && lat <= 42 && lon >= 26 && lon <= 63) {
    return 'Middle East, Levant & Persian Gulf / Red Sea corridor';
  }
  if (lat >= 35 && lat <= 72 && lon >= -12 && lon <= 42) {
    return lat >= 54 ? 'Northern Europe & Baltic / North Sea basin' : 'Central & Southern Europe / Mediterranean basin';
  }
  if (lat >= -11 && lat <= 54 && lon >= 98 && lon <= 148) {
    return lat >= 18 ? 'East Asia & Pacific rim' : 'Maritime & Mainland Southeast Asia';
  }
  if (lat >= -35 && lat <= 37 && lon >= -18 && lon <= 52) {
    if (lat > 20) return 'North Africa & Sahara belt';
    if (lat >= -5) return 'West, Central & East Africa';
    return 'Southern Africa & southern Indian Ocean margin';
  }
  if (lat >= 14 && lat <= 75 && lon >= -170 && lon <= -52) {
    return 'North America & adjacent ocean basins';
  }
  if (lat >= -56 && lat <= 13 && lon >= -82 && lon <= -34) {
    return 'South America & Andean / Atlantic-Pacific margins';
  }
  if (lat >= -48 && lat <= -10 && lon >= 110 && lon <= 180) {
    return 'Australia, New Zealand & Southwest Pacific';
  }
  if (lon >= -75 && lon <= 20 && Math.abs(lat) < 65) {
    return 'Atlantic Ocean basin';
  }
  if (lon > 20 && lon < 115 && lat < 25) {
    return 'Indian Ocean basin';
  }
  if (Math.abs(lat) >= 66.5) {
    return lat >= 0 ? 'Arctic high-latitude region' : 'Antarctic / Southern Ocean region';
  }
  return 'Pacific Ocean basin';
}

export function buildGeoSummary(lat: number, lon: number): GeoSummary {
  return {
    lat,
    lon,
    zoneLabel: describeLatitudeZone(lat),
    regionLabel: describeBroadRegion(lat, lon),
  };
}

export function bearingToCardinal(deg: number): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const idx = Math.round(((deg % 360) / 360) * 16) % 16;
  return dirs[idx];
}

export function buildMeasureSummary(
  a: [number, number],
  b: [number, number]
): MeasureSummary {
  const distanceKm = haversineKm(a, b);
  const distanceNm = distanceKm * 0.539957;
  const bearingDeg = initialBearingDeg(a, b);
  return {
    distanceKm,
    distanceNm,
    bearingDeg,
    cardinal: bearingToCardinal(bearingDeg),
    arcPoints: greatCirclePoints(a, b, 48),
  };
}
