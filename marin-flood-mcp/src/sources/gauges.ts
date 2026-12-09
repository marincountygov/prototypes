/** NWS National Water Prediction Service gauges: creek stage, flood category and flood stages. */
import { getJson } from "../http.js";
import { MARIN_GAUGES, type Gauge } from "../marin.js";

const SOURCE = "NWS National Water Prediction Service";
const API = "https://api.water.noaa.gov/nwps/v1/gauges";
const MISSING = -999;

type Reading = { primary: number; primaryUnit: string; floodCategory: string; validTime: string };
type Category = { stage: number };
type GaugeDetail = {
  lid: string;
  usgsId?: string;
  latitude: number;
  longitude: number;
  status: { observed: Reading; forecast: Reading };
  flood: { categories: Record<"action" | "minor" | "moderate" | "major", Category> };
  inService?: { enabled?: boolean } | boolean;
};

export type GaugeStatus = {
  lid: string;
  name: string;
  community: string;
  kind: Gauge["kind"];
  inService: boolean;
  stageFeet: number | null;
  observedAt: string | null;
  category: string;
  forecastCategory: string | null;
  floodStages: { action?: number; minor?: number; moderate?: number; major?: number };
  feetBelowFlood: number | null;
  level: number; // 0 normal or unknown, 1 action, 2 minor, 3 moderate, 4 major
  usgsId: string | null;
  latitude: number;
  longitude: number;
  url: string;
};

const CATEGORY_LEVEL: Record<string, number> = { action: 1, minor: 2, moderate: 3, major: 4 };

const CATEGORY_TEXT: Record<string, string> = {
  no_flooding: "Below flood stage",
  action: "Action stage (near flooding)",
  minor: "Minor flooding",
  moderate: "Moderate flooding",
  major: "Major flooding",
  not_defined: "No flood stage defined for this gauge",
  obs_not_current: "Reading not current",
  out_of_service: "Out of service",
  low_threshold: "Low water"
};

export function describeCategory(category: string): string {
  return CATEGORY_TEXT[category] ?? category.replaceAll("_", " ");
}

function stage(c: Category | undefined): number | undefined {
  return c && c.stage > -9000 ? c.stage : undefined;
}

export async function gaugeStatus(gauge: Gauge, signal?: AbortSignal): Promise<GaugeStatus> {
  const d = await getJson<GaugeDetail>(SOURCE, `${API}/${gauge.lid}`, signal, 300);
  const obs = d.status.observed;
  const hasReading = obs.primary !== MISSING && obs.primary > -900;
  const stages = {
    action: stage(d.flood.categories.action),
    minor: stage(d.flood.categories.minor),
    moderate: stage(d.flood.categories.moderate),
    major: stage(d.flood.categories.major)
  };
  const stageFeet = hasReading ? obs.primary : null;
  const fc = d.status.forecast.floodCategory;
  const inService = typeof d.inService === "boolean" ? d.inService : d.inService?.enabled !== false;
  return {
    lid: gauge.lid,
    name: gauge.label,
    community: gauge.community,
    kind: gauge.kind,
    inService,
    stageFeet,
    observedAt: hasReading ? obs.validTime : null,
    category: inService ? obs.floodCategory : "out_of_service",
    forecastCategory: fc && fc !== "fcst_not_current" && fc !== "out_of_service" ? fc : null,
    floodStages: stages,
    feetBelowFlood: stageFeet !== null && stages.minor !== undefined ? Math.round((stages.minor - stageFeet) * 100) / 100 : null,
    level: inService && hasReading ? (CATEGORY_LEVEL[obs.floodCategory] ?? 0) : 0,
    usgsId: d.usgsId || null,
    latitude: d.latitude,
    longitude: d.longitude,
    url: `https://water.noaa.gov/gauges/${gauge.lid.toLowerCase()}`
  };
}

/** Every Marin gauge, fetched in parallel. Gauges that fail come back as errors, not exceptions. */
export async function allGauges(signal?: AbortSignal): Promise<{ gauges: GaugeStatus[]; errors: string[] }> {
  const results = await Promise.allSettled(MARIN_GAUGES.map(g => gaugeStatus(g, signal)));
  const gauges: GaugeStatus[] = [];
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") gauges.push(r.value);
    else errors.push(`${MARIN_GAUGES[i].label}: ${(r.reason as Error).message}`);
  });
  return { gauges, errors };
}
