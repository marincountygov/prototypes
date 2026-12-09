/** National Weather Service: active alerts for Marin, and rain forecasts for a point. */
import { getJson } from "../http.js";
import { cleanText } from "../guard.js";
import { MARIN_SAME_CODE } from "../marin.js";

const SOURCE = "National Weather Service";
const API = "https://api.weather.gov";

type AlertFeature = {
  properties: {
    id: string;
    event: string;
    headline: string | null;
    severity: string;
    urgency: string;
    certainty: string;
    areaDesc: string;
    onset: string | null;
    ends: string | null;
    expires: string | null;
    description: string | null;
    instruction: string | null;
    geocode: { SAME?: string[]; UGC?: string[] };
  };
};

export type Alert = {
  event: string;
  headline: string | null;
  severity: string;
  urgency: string;
  areas: string;
  onset: string | null;
  ends: string | null;
  description: string | null;
  instruction: string | null;
  floodRelated: boolean;
};

const FLOOD_WORDS = /flood|coastal|high surf|storm|rain|surge|tide|wind/i;

/** Active NWS alerts whose area includes Marin County. */
export async function marinAlerts(signal?: AbortSignal): Promise<Alert[]> {
  const body = await getJson<{ features: AlertFeature[] }>(SOURCE, `${API}/alerts/active?area=CA`, signal, 120);
  return body.features
    .filter(f => f.properties.geocode.SAME?.includes(MARIN_SAME_CODE))
    .map(f => ({
      event: cleanText(f.properties.event, 80),
      headline: cleanText(f.properties.headline, 300) || null,
      severity: cleanText(f.properties.severity, 20),
      urgency: cleanText(f.properties.urgency, 20),
      areas: cleanText(f.properties.areaDesc, 400),
      onset: f.properties.onset,
      ends: f.properties.ends ?? f.properties.expires,
      description: cleanText(f.properties.description, 2500) || null,
      instruction: cleanText(f.properties.instruction, 1200) || null,
      floodRelated: FLOOD_WORDS.test(f.properties.event)
    }));
}

type PointResponse = { properties: { gridId: string; gridX: number; gridY: number; forecast: string; relativeLocation?: { properties: { city: string } } } };
type Series = { uom: string; values: { validTime: string; value: number | null }[] };
type GridResponse = { properties: { quantitativePrecipitation: Series; probabilityOfPrecipitation: Series } };
type ForecastResponse = { properties: { periods: { name: string; shortForecast: string; detailedForecast: string; probabilityOfPrecipitation?: { value: number | null } }[] } };

/** Parse ISO 8601 durations like PT6H or P1DT6H into hours. */
export function durationHours(iso: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(iso);
  if (!m) return 0;
  return Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0) + Number(m[3] ?? 0) / 60;
}

function interval(validTime: string): { start: number; end: number } {
  const [startIso, dur] = validTime.split("/");
  const start = Date.parse(startIso);
  return { start, end: start + durationHours(dur) * 3_600_000 };
}

export type RainForecast = {
  place: string | null;
  hours: number;
  totalInches: number;
  maxChanceOfRain: number | null;
  byDay: { date: string; inches: number }[];
  periods: { name: string; forecast: string; chanceOfRain: number | null }[];
  forecastUrl: string;
};

/** Forecast rainfall for the next `hours` hours at a point, from the NWS gridded forecast. */
export async function rainForecast(lat: number, lon: number, hours: number, signal?: AbortSignal): Promise<RainForecast> {
  const point = await getJson<PointResponse>(SOURCE, `${API}/points/${lat.toFixed(4)},${lon.toFixed(4)}`, signal, 86_400);
  const { gridId, gridX, gridY } = point.properties;
  const [grid, forecast] = await Promise.all([
    getJson<GridResponse>(SOURCE, `${API}/gridpoints/${gridId}/${gridX},${gridY}`, signal, 900),
    getJson<ForecastResponse>(SOURCE, point.properties.forecast, signal, 900)
  ]);

  const now = Date.now();
  const windowEnd = now + hours * 3_600_000;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" });
  const byDay = new Map<string, number>();
  let totalMm = 0;

  for (const v of grid.properties.quantitativePrecipitation.values) {
    if (!v.value) continue;
    const { start, end } = interval(v.validTime);
    const overlap = Math.min(end, windowEnd) - Math.max(start, now);
    if (overlap <= 0) continue;
    const mm = v.value * (overlap / (end - start)); // pro-rate periods that straddle the window
    totalMm += mm;
    const key = day.format(new Date(Math.max(start, now)));
    byDay.set(key, (byDay.get(key) ?? 0) + mm);
  }

  let maxPop: number | null = null;
  for (const v of grid.properties.probabilityOfPrecipitation.values) {
    const { start, end } = interval(v.validTime);
    if (end <= now || start >= windowEnd || v.value === null) continue;
    maxPop = Math.max(maxPop ?? 0, v.value);
  }

  const mmToIn = (mm: number) => Math.round((mm / 25.4) * 100) / 100;
  const periodCount = Math.min(14, Math.max(2, Math.ceil(hours / 12)));
  return {
    place: cleanText(point.properties.relativeLocation?.properties.city, 60) || null,
    hours,
    totalInches: mmToIn(totalMm),
    maxChanceOfRain: maxPop,
    byDay: [...byDay.entries()].map(([date, mm]) => ({ date, inches: mmToIn(mm) })),
    periods: forecast.properties.periods.slice(0, periodCount).map(p => ({
      name: cleanText(p.name, 40),
      forecast: cleanText(p.shortForecast, 160),
      chanceOfRain: p.probabilityOfPrecipitation?.value ?? null
    })),
    forecastUrl: `https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`
  };
}
