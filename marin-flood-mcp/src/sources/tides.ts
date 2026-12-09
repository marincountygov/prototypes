/** NOAA CO-OPS tides and water levels. All heights are feet above MLLW. */
import { getJson, withParams } from "../http.js";

const SOURCE = "NOAA Tides and Currents";
const DATA_API = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const META_API = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations";

type DataPoint = { t: string; v: string; type?: string };
type DataResponse = { predictions?: DataPoint[]; data?: DataPoint[]; error?: { message: string } };

async function datagetter(params: Record<string, string>, signal?: AbortSignal, ttl = 0): Promise<DataPoint[]> {
  const url = withParams(DATA_API, {
    ...params,
    datum: "MLLW",
    units: "english",
    time_zone: "lst_ldt",
    format: "json",
    application: "marin_flood_mcp"
  });
  const body = await getJson<DataResponse>(SOURCE, url, signal, ttl);
  if (body.error) throw new Error(`${SOURCE}: ${body.error.message}`);
  return body.predictions ?? body.data ?? [];
}

export type HighLow = { time: string; type: "high" | "low"; feet: number };

/** High and low tide predictions. Dates are YYYY-MM-DD in Pacific time. */
export async function tidePredictions(station: string, begin: string, end: string, signal?: AbortSignal): Promise<HighLow[]> {
  const points = await datagetter(
    { product: "predictions", station, begin_date: begin.replaceAll("-", ""), end_date: end.replaceAll("-", ""), interval: "hilo" },
    signal,
    3600
  );
  return points.map(p => ({ time: p.t, type: p.type === "H" ? "high" : "low", feet: Number(p.v) }));
}

export type Anomaly = { time: string; observedFeet: number; predictedFeet: number; anomalyFeet: number };

/**
 * Latest observed water level and the gap from the astronomical prediction at the same minute.
 * A positive gap means water is running higher than the tide tables (storm surge, El Nino, wind).
 */
export async function currentAnomaly(station: string, signal?: AbortSignal): Promise<Anomaly | null> {
  const observed = await datagetter({ product: "water_level", station, date: "latest" }, signal, 300);
  const last = observed.at(-1);
  if (!last || last.v === "") return null;
  const predicted = await datagetter({ product: "predictions", station, date: "today", interval: "6" }, signal, 3600);
  const match = predicted.find(p => p.t === last.t);
  if (!match) return null;
  const observedFeet = Number(last.v);
  const predictedFeet = Number(match.v);
  return { time: last.t, observedFeet, predictedFeet, anomalyFeet: round2(observedFeet - predictedFeet) };
}

export type FloodThresholds = { nwsMinor?: number; nosMinor?: number; nosModerate?: number; nosMajor?: number };

type FloodLevels = Record<string, number | null | string>;
type Datums = { datums: { name: string; value: number }[] };

/** Coastal flood thresholds for a station, converted from station datum to feet above MLLW. */
export async function floodThresholds(station: string, signal?: AbortSignal): Promise<FloodThresholds> {
  const [levels, datums] = await Promise.all([
    getJson<FloodLevels>(SOURCE, `${META_API}/${station}/floodlevels.json`, signal, 86_400),
    getJson<Datums>(SOURCE, `${META_API}/${station}/datums.json`, signal, 86_400)
  ]);
  const mllw = datums.datums.find(d => d.name === "MLLW")?.value;
  if (mllw === undefined) return {};
  const toMllw = (key: string): number | undefined => {
    const v = levels[key];
    return typeof v === "number" ? round2(v - mllw) : undefined;
  };
  return {
    nwsMinor: toMllw("nws_minor"),
    nosMinor: toMllw("nos_minor"),
    nosModerate: toMllw("nos_moderate"),
    nosMajor: toMllw("nos_major")
  };
}

/** The threshold to compare against: NWS minor if set, otherwise NOAA's minor high tide flooding level. */
export function primaryThreshold(t: FloodThresholds): { feet: number; label: string } | null {
  if (t.nwsMinor !== undefined) return { feet: t.nwsMinor, label: "NWS minor coastal flooding" };
  if (t.nosMinor !== undefined) return { feet: t.nosMinor, label: "NOAA minor high tide flooding" };
  return null;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
