/** ArcGIS queries against Marin County GIS open data, plus address lookup. */
import { getJson, withParams } from "../http.js";
import { cleanText } from "../guard.js";
import { GIS, inMarinBbox } from "../marin.js";

type QueryResponse<A> = { features?: { attributes: A; geometry?: { x: number; y: number } }[]; error?: { message: string } };

/** Attributes of every feature in a layer that contains the point. */
export async function pointQuery<A>(source: string, layerUrl: string, lat: number, lon: number, outFields: string, signal?: AbortSignal): Promise<A[]> {
  const url = withParams(`${layerUrl}/query`, {
    geometry: `${lon},${lat}`,
    geometryType: "esriGeometryPoint",
    inSR: 4326,
    spatialRel: "esriSpatialRelIntersects",
    outFields,
    returnGeometry: "false",
    f: "json"
  });
  const body = await getJson<QueryResponse<A>>(source, url, signal, 86_400);
  if (body.error) throw new Error(`${source}: ${body.error.message}`);
  return (body.features ?? []).map(f => cleanAttributes(f.attributes));
}

/** GIS attribute values are upstream data: clean every string before it can reach the model. */
function cleanAttributes<A>(attributes: A): A {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attributes as Record<string, unknown>)) out[k] = typeof v === "string" ? cleanText(v, 200) : v;
  return out as A;
}

/** Features within `meters` of a point, nearest first, with distance in meters. */
export async function nearby<A>(source: string, layerUrl: string, lat: number, lon: number, meters: number, outFields: string, signal?: AbortSignal): Promise<(A & { distanceMeters: number })[]> {
  const url = withParams(`${layerUrl}/query`, {
    geometry: `${lon},${lat}`,
    geometryType: "esriGeometryPoint",
    inSR: 4326,
    distance: meters,
    units: "esriSRUnit_Meter",
    spatialRel: "esriSpatialRelIntersects",
    outFields,
    outSR: 4326,
    returnGeometry: "true",
    f: "json"
  });
  const body = await getJson<QueryResponse<A>>(source, url, signal, 86_400);
  if (body.error) throw new Error(`${source}: ${body.error.message}`);
  return (body.features ?? [])
    .map(f => ({ ...cleanAttributes(f.attributes), distanceMeters: f.geometry ? Math.round(haversine(lat, lon, f.geometry.y, f.geometry.x)) : meters }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

export type Located = { latitude: number; longitude: number; matchedAddress: string; source: string };

type CensusResponse = { result: { addressMatches: { matchedAddress: string; coordinates: { x: number; y: number } }[] } };
type SitusAttributes = { Formatted: string; MailCity: string | null; ZipCode: string | null };

/**
 * Turn a street address into coordinates. Tries the county's own address points first
 * (exact Marin addresses), then the US Census geocoder.
 */
export async function geocode(address: string, signal?: AbortSignal): Promise<Located> {
  const county = await situsLookup(address, signal).catch(() => null);
  if (county) return county;

  const withState = /\bCA\b|california/i.test(address) ? address : `${address}, CA`;
  const url = withParams("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress", {
    address: withState,
    benchmark: "Public_AR_Current",
    format: "json"
  });
  const body = await getJson<CensusResponse>("US Census geocoder", url, signal, 86_400);
  const match = body.result.addressMatches.find(m => inMarinBbox(m.coordinates.y, m.coordinates.x));
  if (!match) {
    throw new Error(
      `Could not find "${address}" in Marin County. Include the street number, street name and city (for example "3501 Civic Center Dr, San Rafael"), or pass latitude and longitude instead.`
    );
  }
  return { latitude: match.coordinates.y, longitude: match.coordinates.x, matchedAddress: cleanText(match.matchedAddress, 150), source: "US Census geocoder" };
}

const SUFFIXES = /\b(street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|lane|ln|court|ct|way|place|pl|highway|hwy|circle|cir|terrace|ter)\b\.?$/i;

async function situsLookup(address: string, signal?: AbortSignal): Promise<Located | null> {
  const first = address.split(",")[0].trim();
  const m = /^(\d+[A-Z]?)\s+(.+)$/i.exec(first);
  if (!m) return null;
  const number = m[1].toUpperCase();
  if (!/^\d{1,6}[A-Z]?$/.test(number)) return null;
  // Only letters, digits, spaces and a few punctuation marks reach the ArcGIS query; quotes are doubled
  const street = m[2].replace(SUFFIXES, "").replace(/[^A-Za-z0-9 .'-]/g, "").trim().toUpperCase().replace(/'/g, "''");
  if (street.length < 3 || street.length > 60) return null;
  const city = address.split(",")[1]?.replace(/[^A-Za-z .'-]/g, "").trim().toUpperCase();

  const url = withParams(`${GIS.addressPoints}/query`, {
    where: `Number='${number}' AND UPPER(Street) LIKE '${street}%'`,
    outFields: "Formatted,MailCity,ZipCode",
    outSR: 4326,
    returnGeometry: "true",
    resultRecordCount: 10,
    f: "json"
  });
  const body = await getJson<QueryResponse<SitusAttributes>>("Marin County address points", url, signal, 86_400);
  let hits = body.features ?? [];
  if (city) {
    const inCity = hits.filter(h => h.attributes.MailCity?.toUpperCase() === city);
    if (inCity.length) hits = inCity;
  }
  // Several cities can share a street name; without a city match, an ambiguous result is worse than the Census fallback
  const distinctCities = new Set(hits.map(h => h.attributes.MailCity));
  const hit = hits[0];
  if (!hit?.geometry || distinctCities.size > 1) return null;
  const a = hit.attributes;
  return {
    latitude: hit.geometry.y,
    longitude: hit.geometry.x,
    matchedAddress: [cleanText(a.Formatted, 80), cleanText(a.MailCity, 40), cleanText(a.ZipCode, 10)]
      .filter(Boolean)
      .map(part => String(part).trim().replace(/\s+/g, " ").toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()))
      .join(", "),
    source: "Marin County address points"
  };
}
