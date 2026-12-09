/** Tool definitions for the Marin Flood MCP server. */
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { audited } from "./guard.js";
import { settle } from "./http.js";
import { FLOOD_RESOURCES, GIS, MARIN_GAUGES, SEA_LEVEL_SCENARIOS, TIDE_STATIONS, inMarinBbox } from "./marin.js";
import { floodDeclarations, floodZone, nfipClaims } from "./sources/fema.js";
import { allGauges, describeCategory, type GaugeStatus } from "./sources/gauges.js";
import { geocode, nearby, pointQuery, type Located } from "./sources/gis.js";
import { currentAnomaly, floodThresholds, primaryThreshold, round2, tidePredictions, type HighLow } from "./sources/tides.js";
import { marinAlerts, rainForecast, type Alert } from "./sources/weather.js";

// ---------- shared helpers ----------

enum Format {
  MARKDOWN = "markdown",
  JSON = "json"
}

const formatArg = z.enum(Format).default(Format.MARKDOWN).describe("'markdown' for readable text (default), 'json' for structured data");

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

const DISCLAIMER =
  "_Informational only, from public data. For emergencies call 911. Official alerts come from AlertMarin and the National Weather Service._";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown> };

function respond(format: Format, data: Record<string, unknown>, markdown: () => string): Result {
  if (format === Format.JSON) return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
  return { content: [{ type: "text", text: markdown() }] };
}

const PACIFIC = "America/Los_Angeles";
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: PACIFIC });
const whenFmt = new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const localFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Dates outside this window are almost certainly mistakes and would only load upstream APIs. */
function validDateInWindow(value: string): boolean {
  const d = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return false;
  const now = Date.now();
  return d.getTime() >= now - 366 * 86_400_000 && d.getTime() <= now + 731 * 86_400_000;
}

function today(): string {
  return dayFmt.format(new Date());
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Format an ISO timestamp in Pacific time. */
function when(iso: string | null): string {
  return iso ? whenFmt.format(new Date(iso)) : "unknown time";
}

/** Format a NOAA local-time string ("2026-12-24 10:37"), which is already Pacific time. */
function local(t: string): string {
  return localFmt.format(new Date(`${t.replace(" ", "T")}:00Z`));
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(Of|And)\b/g, w => w.toLowerCase());
}

function ft(n: number | null | undefined): string {
  return n === null || n === undefined ? "n/a" : `${n.toFixed(2)} ft`;
}

function signedFt(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)} ft`;
}

const locationShape = {
  address: z
    .string()
    .min(5)
    .max(120)
    .regex(/^[A-Za-z0-9 .,'#\/-]+$/, "Use only letters, numbers, spaces and . , ' # / -")
    .optional()
    .describe("Street address in Marin, e.g. '3501 Civic Center Dr, San Rafael'"),
  latitude: z.number().min(37.75).max(38.4).optional().describe("Latitude, e.g. 37.9735. Use with longitude instead of an address."),
  longitude: z.number().min(-123.1).max(-122.35).optional().describe("Longitude, e.g. -122.5311")
};

async function resolveLocation(
  args: { address?: string; latitude?: number; longitude?: number },
  signal: AbortSignal,
  fallback?: Located
): Promise<Located> {
  if (args.latitude !== undefined && args.longitude !== undefined) {
    if (!inMarinBbox(args.latitude, args.longitude)) {
      throw new Error("Those coordinates are outside Marin County. This server only covers Marin.");
    }
    return { latitude: args.latitude, longitude: args.longitude, matchedAddress: `${args.latitude}, ${args.longitude}`, source: "coordinates given" };
  }
  if (args.address) return geocode(args.address, signal);
  if (fallback) return fallback;
  throw new Error("Give an address (for example '3501 Civic Center Dr, San Rafael') or both latitude and longitude.");
}

const CIVIC_CENTER: Located = { latitude: 37.9989, longitude: -122.5303, matchedAddress: "San Rafael (Marin Civic Center), default location", source: "default" };

// ---------- tide outlook (shared with the situation tool) ----------

type TideRow = HighLow & { vsThresholdFeet: number | null; withAnomalyFeet: number | null; atOrAboveThreshold: boolean; possibleWithAnomaly: boolean };
type StationOutlook = {
  station: string;
  name: string;
  covers: string;
  threshold: { feet: number; label: string } | null;
  anomaly: { time: string; observedFeet: number; predictedFeet: number; anomalyFeet: number } | null;
  tides: TideRow[];
  error?: string;
};

async function stationOutlook(stationId: string, start: string, end: string, signal: AbortSignal, highsOnly: boolean): Promise<StationOutlook> {
  const station = TIDE_STATIONS.find(s => s.id === stationId)!;
  const [preds, thresholds, anomaly] = await Promise.all([
    tidePredictions(station.id, start, end, signal),
    settle(floodThresholds(station.id, signal)),
    settle(currentAnomaly(station.id, signal))
  ]);
  const threshold = thresholds.ok ? primaryThreshold(thresholds.value) : null;
  const a = anomaly.ok ? anomaly.value : null;
  const tides = preds
    .filter(p => !highsOnly || p.type === "high")
    .map(p => {
      const withAnomaly = a ? round2(p.feet + a.anomalyFeet) : null;
      return {
        ...p,
        vsThresholdFeet: threshold ? round2(p.feet - threshold.feet) : null,
        withAnomalyFeet: withAnomaly,
        atOrAboveThreshold: threshold ? p.feet >= threshold.feet : false,
        possibleWithAnomaly: threshold && withAnomaly !== null ? p.feet < threshold.feet && withAnomaly >= threshold.feet : false
      };
    });
  return { station: station.id, name: station.name, covers: station.covers, threshold, anomaly: a, tides };
}

function tideMarkdown(o: StationOutlook): string {
  const lines = [`### ${o.name} (NOAA ${o.station})`, `_Covers: ${o.covers}_`, ""];
  if (o.threshold) lines.push(`Flood threshold: **${ft(o.threshold.feet)}** above MLLW (${o.threshold.label}).`);
  else lines.push("NOAA publishes no coastal flood threshold for this station, so tides are shown without a flood comparison.");
  if (o.anomaly) {
    lines.push(
      `Right now (${local(o.anomaly.time)}): observed ${ft(o.anomaly.observedFeet)} vs predicted ${ft(o.anomaly.predictedFeet)}, so water is running **${signedFt(o.anomaly.anomalyFeet)}** relative to the tide tables.`
    );
  }
  lines.push("", "| Time | Tide | Predicted | vs threshold | If today's anomaly holds |", "|---|---|---|---|---|");
  for (const t of o.tides) {
    const vs = t.vsThresholdFeet === null ? "n/a" : signedFt(t.vsThresholdFeet);
    const flag = t.atOrAboveThreshold ? " ⚠" : "";
    const possible = t.possibleWithAnomaly ? " (over threshold)" : "";
    lines.push(`| ${local(t.time)} | ${t.type} | ${ft(t.feet)}${flag} | ${vs} | ${ft(t.withAnomalyFeet)}${possible} |`);
  }
  return lines.join("\n");
}

// ---------- creek helpers ----------

function gaugeLine(g: GaugeStatus): string {
  const stage = g.stageFeet === null ? "no reading" : ft(g.stageFeet);
  const below = g.feetBelowFlood === null ? "" : g.feetBelowFlood >= 0 ? `, ${g.feetBelowFlood.toFixed(2)} ft below minor flood stage` : `, ${(-g.feetBelowFlood).toFixed(2)} ft ABOVE minor flood stage`;
  const ageHours = g.observedAt ? (Date.now() - Date.parse(g.observedAt)) / 3_600_000 : null;
  const stale = ageHours !== null && ageHours > 3 ? ` (${Math.round(ageHours)} hours old)` : "";
  return `- **${g.name}** (${g.community}): ${stage}${below}. ${describeCategory(g.category)}${g.forecastCategory ? `; NWS forecast: ${describeCategory(g.forecastCategory)}` : ""}. Reading ${when(g.observedAt)}${stale}.`;
}

function alertLine(a: Alert): string {
  const window = a.onset || a.ends ? ` (${a.onset ? `from ${when(a.onset)}` : ""}${a.ends ? ` until ${when(a.ends)}` : ""})` : "";
  // NWS descriptions lead with "* WHAT...": that sentence says more than the headline
  const what = a.description ? /\*\s*WHAT\.\.\.([\s\S]*?)(?:\n\s*\n|\n\*|$)/.exec(a.description)?.[1] : undefined;
  const summary = what ? what.replace(/\s+/g, " ").trim() : (a.headline ?? a.areas);
  return `- **${a.event}**${window}: ${summary}`;
}

/** Current Pacific time in NOAA's local format, "YYYY-MM-DD HH:MM". */
function nowLocal(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: PACIFIC, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map(p => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

// ---------- registration ----------

export function registerTools(server: McpServer): void {
  server.registerTool(
    "marin_flood_situation",
    {
      title: "Marin flood situation right now",
      description: `One-call snapshot of flood conditions across Marin County: active NWS alerts, any creek gauge at or near flood stage, the next 3 days of high tides against the coastal flood threshold, how far water is running above the tide tables right now, and 48-hour rain for central Marin.

Start here for questions like "Is anything flooding in Marin?", "How bad will the king tides be this week?", or "Should I be worried about flooding today?". Use the specific tools (marin_flood_tide_outlook, marin_flood_creek_status, marin_flood_rain_forecast, marin_flood_address_profile) for detail.`,
      inputSchema: z.strictObject({ response_format: formatArg }),
      annotations: READ_ONLY
    },
    audited("marin_flood_situation", async ({ response_format }, ctx) => {
      const signal = ctx.mcpReq.signal;
      const start = today();
      const [alerts, gauges, tides, rain] = await Promise.all([
        settle(marinAlerts(signal)),
        settle(allGauges(signal)),
        settle(stationOutlook("9414290", start, addDays(start, 3), signal, true).then(o => ({ ...o, tides: o.tides.filter(t => t.time >= nowLocal()).slice(0, 6) }))),
        settle(rainForecast(CIVIC_CENTER.latitude, CIVIC_CENTER.longitude, 48, signal))
      ]);

      const floodAlerts = alerts.ok ? alerts.value.filter(a => a.floodRelated) : [];
      const elevated = gauges.ok ? gauges.value.gauges.filter(g => g.level >= 1) : [];
      const tideHits = tides.ok ? tides.value.tides.filter(t => t.atOrAboveThreshold || t.possibleWithAnomaly) : [];
      const rainIn = rain.ok ? rain.value.totalInches : null;

      const warning = floodAlerts.some(a => /warning/i.test(a.event)) || elevated.some(g => g.level >= 2);
      const watch = floodAlerts.length > 0 || elevated.length > 0 || tideHits.length > 0 || (rainIn ?? 0) >= 1;
      const level = warning ? "flooding_or_warning" : watch ? "elevated" : "normal";
      const headline = warning
        ? "Flood warning or flooding reported in Marin."
        : watch
          ? "Elevated flood risk in Marin: see details below."
          : "No flood alerts, no creeks near flood stage, and no high tides over the flood threshold in the next 3 days.";

      const data = {
        checkedAt: new Date().toISOString(),
        level,
        headline,
        alerts: alerts.ok ? alerts.value : { error: alerts.error },
        elevatedGauges: elevated,
        gaugesChecked: gauges.ok ? gauges.value.gauges.length : 0,
        gaugeErrors: gauges.ok ? gauges.value.errors : [gauges.error],
        sanFranciscoTides: tides.ok ? tides.value : { error: tides.error },
        rainNext48h: rain.ok ? rain.value : { error: rain.error }
      };

      return respond(response_format, data, () => {
        const lines = [`# Marin flood situation`, `_Checked ${when(data.checkedAt)}_`, "", `**${headline}**`, ""];

        lines.push("## Alerts (National Weather Service)");
        if (!alerts.ok) lines.push(`Could not load alerts: ${alerts.error}`);
        else if (alerts.value.length === 0) lines.push("No active NWS alerts for Marin.");
        else lines.push(...alerts.value.map(alertLine));

        lines.push("", "## Creeks");
        if (!gauges.ok) lines.push(`Could not load gauges: ${gauges.error}`);
        else {
          const g = gauges.value;
          if (elevated.length === 0) lines.push(`None of the ${g.gauges.length} Marin gauges is at action stage or higher.`);
          else lines.push(...elevated.map(gaugeLine));
          if (g.errors.length) lines.push(`_${g.errors.length} gauge(s) did not respond._`);
        }

        lines.push("", "## Bay tides (San Francisco reference, next 3 days, highest first)");
        if (!tides.ok) lines.push(`Could not load tides: ${tides.error}`);
        else {
          const t = tides.value;
          if (t.anomaly) lines.push(`Water is running **${signedFt(t.anomaly.anomalyFeet)}** relative to the tide tables right now.`);
          const top = [...t.tides].sort((a, b) => b.feet - a.feet).slice(0, 3);
          for (const h of top) {
            const vs = h.vsThresholdFeet === null ? "" : ` (${signedFt(h.vsThresholdFeet)} vs the ${ft(t.threshold?.feet)} flood threshold)`;
            lines.push(`- ${local(h.time)}: ${ft(h.feet)} predicted${vs}${h.withAnomalyFeet !== null ? `, about ${ft(h.withAnomalyFeet)} if today's anomaly holds` : ""}${h.atOrAboveThreshold ? " ⚠ over threshold" : h.possibleWithAnomaly ? " ⚠ over threshold with current surge" : ""}`);
          }
        }

        lines.push("", "## Rain (central Marin, next 48 hours)");
        if (!rain.ok) lines.push(`Could not load rain forecast: ${rain.error}`);
        else lines.push(`${rain.value.totalInches.toFixed(2)} in forecast. Highest chance of rain: ${rain.value.maxChanceOfRain ?? 0}%.`);

        lines.push("", "Sources: NWS alerts and gridded forecast, NWS National Water Prediction Service gauges, NOAA CO-OPS tides.", DISCLAIMER);
        return lines.join("\n");
      });
    })
  );

  server.registerTool(
    "marin_flood_tide_outlook",
    {
      title: "Tide and king tide outlook",
      description: `Predicted high (and optionally low) tides for Marin's NOAA tide stations, compared with each station's official coastal flood threshold, plus how far observed water is running above or below the tide tables right now.

Stations: 9414290 San Francisco (the reference for Bay king tides: Sausalito, Marin City, Mill Valley, Tiburon, Corte Madera, Larkspur), 9414863 Richmond (San Rafael and San Pablo Bay shore), 9415020 Point Reyes (West Marin coast). Heights are feet above MLLW. Predictions are astronomical only; storms, wind and El Nino add to them, which is what the "anomaly" column estimates.

Examples: "When are the king tides this month?" -> start_date today, days 31. "Will the Dec 24 high tide flood?" -> start_date 2026-12-24, days 1.`,
      inputSchema: z.strictObject({
        station: z.enum(["all", "9414290", "9414863", "9415020"]).default("9414290").describe("NOAA station ID, or 'all' for all three"),
        start_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .refine(validDateInWindow, "Use a real date between one year ago and two years from today")
          .optional()
          .describe("First day, YYYY-MM-DD in Pacific time. Defaults to today. Must be within one year back and two years ahead."),
        days: z.number().int().min(1).max(31).default(7).describe("Number of days to cover, 1 to 31"),
        include_lows: z.boolean().default(false).describe("Include low tides as well as highs"),
        response_format: formatArg
      }),
      annotations: READ_ONLY
    },
    audited("marin_flood_tide_outlook", async ({ station, start_date, days, include_lows, response_format }, ctx) => {
      const start = start_date ?? today();
      const end = addDays(start, days - 1);
      const ids = station === "all" ? TIDE_STATIONS.map(s => s.id) : [station];
      const results = await Promise.all(
        ids.map(id =>
          stationOutlook(id, start, end, ctx.mcpReq.signal, !include_lows).catch((e: Error) => {
            const s = TIDE_STATIONS.find(x => x.id === id)!;
            return { station: id, name: s.name, covers: s.covers, threshold: null, anomaly: null, tides: [], error: e.message } as StationOutlook;
          })
        )
      );
      const data = { start, end, units: "feet above MLLW", stations: results };
      return respond(response_format, data, () => {
        const lines = [`# Tide outlook, ${start} to ${end}`, ""];
        for (const r of results) lines.push(r.error ? `### ${r.name}\nCould not load: ${r.error}` : tideMarkdown(r), "");
        lines.push("⚠ marks a predicted tide at or above the flood threshold. The last column adds today's observed anomaly; it is a rough guide for the next few days only, because surge changes with each storm.", "Source: NOAA CO-OPS (tidesandcurrents.noaa.gov).", DISCLAIMER);
        return lines.join("\n");
      });
    })
  );

  server.registerTool(
    "marin_flood_creek_status",
    {
      title: "Marin creek and gauge status",
      description: `Current water level and NWS flood category for all 17 National Weather Service gauges in Marin County: Corte Madera Creek at Ross, San Anselmo Creek, Sleepy Hollow Creek, Fairfax Creek, Arroyo Corte Madera del Presidio (Mill Valley), Coyote Creek (Tam Valley), Novato Creek (3 gauges), Redwood Creek (Muir Beach), Lagunitas Creek (2), Olema Creek, Walker Creek, and the Point Reyes and Bolinas Lagoon tide gauges.

Each gauge shows its stage, its flood stages where NWS has set them, how far it is below minor flood stage, and any NWS river forecast (NWS issues those only during events).

Examples: "Is Corte Madera Creek flooding?", "Which creeks are rising?" -> only_elevated=true.`,
      inputSchema: z.strictObject({
        only_elevated: z.boolean().default(false).describe("Return only gauges at action stage or higher"),
        community: z.string().max(60).regex(/^[A-Za-z .'-]+$/).optional().describe("Filter by community name, e.g. 'Novato', 'San Anselmo', 'Fairfax'"),
        response_format: formatArg
      }),
      annotations: READ_ONLY
    },
    audited("marin_flood_creek_status", async ({ only_elevated, community, response_format }, ctx) => {
      const { gauges, errors } = await allGauges(ctx.mcpReq.signal);
      let list = gauges;
      if (community) {
        const c = community.toLowerCase();
        list = list.filter(g => g.community.toLowerCase().includes(c) || g.name.toLowerCase().includes(c));
      }
      if (only_elevated) list = list.filter(g => g.level >= 1);
      list.sort((a, b) => b.level - a.level || (a.feetBelowFlood ?? 999) - (b.feetBelowFlood ?? 999));
      const data = { checkedAt: new Date().toISOString(), count: list.length, gauges: list, errors };
      return respond(response_format, data, () => {
        const lines = [`# Marin creek gauges`, `_Checked ${when(data.checkedAt)}_`, ""];
        if (list.length === 0) {
          lines.push(only_elevated ? "No Marin gauges are at action stage or higher." : `No gauges match "${community}". Known communities: ${[...new Set(MARIN_GAUGES.map(g => g.community))].join("; ")}.`);
        } else lines.push(...list.map(gaugeLine));
        if (errors.length) lines.push("", `_Did not respond: ${errors.join("; ")}_`);
        lines.push("", "Gauge pages: https://water.noaa.gov/gauges/<id>. Source: NWS National Water Prediction Service (includes USGS and county ALERT gauges).", DISCLAIMER);
        return lines.join("\n");
      });
    })
  );

  server.registerTool(
    "marin_flood_alerts",
    {
      title: "Active weather and flood alerts for Marin",
      description: `Active National Weather Service alerts that cover Marin County, such as Coastal Flood Advisories and Warnings, Flood Watches, Flash Flood Warnings, High Surf, and Wind Advisories, with timing, description and NWS instructions.

These are the official NWS products. AlertMarin carries the county's own emergency alerts and evacuation orders, which this tool cannot see.`,
      inputSchema: z.strictObject({
        flood_only: z.boolean().default(false).describe("Only flood, coastal, storm, rain, surf and wind related alerts"),
        response_format: formatArg
      }),
      annotations: READ_ONLY
    },
    audited("marin_flood_alerts", async ({ flood_only, response_format }, ctx) => {
      const all = await marinAlerts(ctx.mcpReq.signal);
      const alerts = flood_only ? all.filter(a => a.floodRelated) : all;
      const data = { checkedAt: new Date().toISOString(), count: alerts.length, alerts };
      return respond(response_format, data, () => {
        const lines = [`# NWS alerts for Marin County`, `_Checked ${when(data.checkedAt)}_`, ""];
        if (alerts.length === 0) lines.push("No active NWS alerts cover Marin right now.");
        for (const a of alerts) {
          lines.push(`## ${a.event}`, `${a.headline ?? ""}`, `Severity: ${a.severity}. Urgency: ${a.urgency}. Areas: ${a.areas}`);
          if (a.description) lines.push("", a.description.trim());
          if (a.instruction) lines.push("", `**What to do:** ${a.instruction.trim()}`);
          lines.push("");
        }
        lines.push("Sign up for county alerts at https://emergency.marincounty.gov/sign-alertmarin. Source: api.weather.gov.", DISCLAIMER);
        return lines.join("\n");
      });
    })
  );

  server.registerTool(
    "marin_flood_rain_forecast",
    {
      title: "Rain forecast for a Marin location",
      description: `Forecast rainfall total, day by day, for a Marin address or point over the next 6 to 168 hours, from the NWS gridded forecast. Also gives the county's 10-year and 100-year storm rainfall for that spot, so a forecast can be read in context ("2.5 inches in 24 hours is about half a 10-year storm here").

Defaults to central San Rafael when no location is given.`,
      inputSchema: z.strictObject({
        ...locationShape,
        hours: z.number().int().min(6).max(168).default(72).describe("Hours ahead to total, 6 to 168"),
        response_format: formatArg
      }),
      annotations: READ_ONLY
    },
    audited("marin_flood_rain_forecast", async ({ address, latitude, longitude, hours, response_format }, ctx) => {
      const signal = ctx.mcpReq.signal;
      const loc = await resolveLocation({ address, latitude, longitude }, signal, CIVIC_CENTER);
      type Depth = { Marin_010YR_24HR: number; Marin_100YR_24HR: number; Marin_010YR_6HR: number; Marin_100YR_6HR: number };
      const [forecast, depth] = await Promise.all([
        rainForecast(loc.latitude, loc.longitude, hours, signal),
        settle(pointQuery<Depth>("Marin County GIS", GIS.rainfallDepth, loc.latitude, loc.longitude, "Marin_010YR_24HR,Marin_100YR_24HR,Marin_010YR_6HR,Marin_100YR_6HR", signal))
      ]);
      const d = depth.ok ? depth.value[0] : undefined;
      const designStorms = d
        ? { tenYear6HrInches: round2(d.Marin_010YR_6HR), tenYear24HrInches: round2(d.Marin_010YR_24HR), hundredYear6HrInches: round2(d.Marin_100YR_6HR), hundredYear24HrInches: round2(d.Marin_100YR_24HR) }
        : null;
      const data = { location: loc, forecast, designStorms };
      return respond(response_format, data, () => {
        const lines = [`# Rain forecast: ${loc.matchedAddress}`, "", `**${forecast.totalInches.toFixed(2)} in** expected over the next ${hours} hours. Highest chance of rain in that window: ${forecast.maxChanceOfRain ?? 0}%.`, ""];
        if (forecast.byDay.length) {
          lines.push("| Day | Rain |", "|---|---|", ...forecast.byDay.map(b => `| ${b.date} | ${b.inches.toFixed(2)} in |`), "");
        }
        if (designStorms) {
          lines.push(`For comparison, at this spot a 10-year storm is ${designStorms.tenYear24HrInches} in over 24 hours (${designStorms.tenYear6HrInches} in over 6 hours) and a 100-year storm is ${designStorms.hundredYear24HrInches} in over 24 hours.`, "");
        }
        lines.push("## NWS forecast", ...forecast.periods.map(p => `- **${p.name}:** ${p.forecast}${p.chanceOfRain !== null ? ` (${p.chanceOfRain}% rain)` : ""}`));
        lines.push("", `Full forecast: ${forecast.forecastUrl}. Sources: NWS, Marin County hydrology layers.`, DISCLAIMER);
        return lines.join("\n");
      });
    })
  );

  server.registerTool(
    "marin_flood_address_profile",
    {
      title: "Flood risk profile for a Marin address",
      description: `Flood risk for one Marin address or point: FEMA flood zone (and whether flood insurance is federally required for mortgages there), which of the county's six sea level rise scenarios reach it, whether it is in a city or unincorporated Marin, its supervisorial district, the nearest county stormwater pump stations, and the nearest creek gauge's current reading.

Examples: "Is 100 Shoreline Hwy, Mill Valley in a flood zone?", "What is the flood risk for my house in Larkspur?"`,
      inputSchema: z.strictObject({ ...locationShape, response_format: formatArg }),
      annotations: READ_ONLY
    },
    audited("marin_flood_address_profile", async ({ address, latitude, longitude, response_format }, ctx) => {
      const signal = ctx.mcpReq.signal;
      const loc = await resolveLocation({ address, latitude, longitude }, signal);
      const { latitude: lat, longitude: lon } = loc;

      type City = { ProperName: string | null; Name: string };
      type Community = { Name: string };
      type District = { District: string; Supervisor: string };
      type Pump = { PS_Name: string; SitusAddress: string | null; SitusCity: string | null; Owner: string | null; BackupGenerator: string | null };

      const [zone, slr, city, community, district, pumps, gauges] = await Promise.all([
        settle(floodZone(lat, lon, signal)),
        Promise.all(SEA_LEVEL_SCENARIOS.map(async s => ({ scenario: s.label, result: await settle(pointQuery<{ SLR: string }>("Marin County GIS", s.url, lat, lon, "SLR", signal)) }))),
        settle(pointQuery<City>("Marin County GIS", GIS.cities, lat, lon, "Name,ProperName", signal)),
        settle(pointQuery<Community>("Marin County GIS", GIS.communities, lat, lon, "Name", signal)),
        settle(pointQuery<District>("Marin County GIS", GIS.supervisorialDistricts, lat, lon, "District,Supervisor", signal)),
        settle(nearby<Pump>("Marin County GIS", GIS.pumpStations, lat, lon, 1500, "PS_Name,SitusAddress,SitusCity,Owner,BackupGenerator", signal)),
        settle(allGauges(signal))
      ]);

      const cityName = city.ok && city.value[0] ? titleCase(city.value[0].ProperName ?? city.value[0].Name) : null;
      const communityName = community.ok && community.value[0] ? community.value[0].Name : null;
      const jurisdiction = cityName ? cityName : `Unincorporated Marin${communityName ? ` (${communityName})` : ""}`;
      const scenarios = slr.map(s => ({ scenario: s.scenario, exposed: s.result.ok ? s.result.value.length > 0 : null }));
      const firstExposed = scenarios.find(s => s.exposed)?.scenario ?? null;

      let nearestGauge: (GaugeStatus & { distanceKm: number }) | null = null;
      if (gauges.ok) {
        for (const g of gauges.value.gauges.filter(x => x.kind === "creek")) {
          const km = Math.hypot((g.latitude - lat) * 111, (g.longitude - lon) * 88);
          if (!nearestGauge || km < nearestGauge.distanceKm) nearestGauge = { ...g, distanceKm: Math.round(km * 10) / 10 };
        }
      }

      const data = {
        location: loc,
        jurisdiction,
        supervisorialDistrict: district.ok && district.value[0] ? district.value[0] : null,
        femaFloodZone: zone.ok ? zone.value : { error: zone.error },
        seaLevelRise: { scenarios, firstExposedScenario: firstExposed },
        nearbyPumpStations: pumps.ok ? pumps.value.slice(0, 5) : { error: pumps.error },
        nearestCreekGauge: nearestGauge
      };

      return respond(response_format, data, () => {
        const lines = [`# Flood profile: ${loc.matchedAddress}`, `_Located via ${loc.source}. ${jurisdiction}${data.supervisorialDistrict ? `, Supervisorial District ${data.supervisorialDistrict.District} (${data.supervisorialDistrict.Supervisor})` : ""}._`, ""];

        lines.push("## FEMA flood zone");
        if (!zone.ok) lines.push(`Could not load: ${zone.error}`);
        else if (!zone.value) lines.push("No FEMA flood zone is mapped at this point.");
        else {
          const z = zone.value;
          lines.push(`**Zone ${z.zone}**: ${z.meaning}.`);
          if (z.baseFloodElevationFeet !== null) lines.push(`Base flood elevation: ${z.baseFloodElevationFeet} ft.`);
          lines.push(z.highRisk ? "This is a Special Flood Hazard Area: flood insurance is required for federally backed mortgages." : "Outside the Special Flood Hazard Area: flood insurance is optional but still available.");
        }

        lines.push("", "## Sea level rise (county scenarios, USGS CoSMoS)");
        lines.push(firstExposed ? `First exposed under: **${firstExposed}**.` : "Not exposed under any of the six county scenarios (up to 5 feet plus a 100-year storm surge).");
        lines.push(...scenarios.map(s => `- ${s.scenario}: ${s.exposed === null ? "could not check" : s.exposed ? "exposed" : "not exposed"}`));

        lines.push("", "## Nearby county pump stations (within 1.5 km)");
        if (!pumps.ok) lines.push(`Could not load: ${pumps.error}`);
        else if (pumps.value.length === 0) lines.push("None within 1.5 km.");
        else lines.push(...pumps.value.slice(0, 5).map(p => `- ${p.PS_Name} pump station, ${p.SitusAddress ?? "address not listed"}${p.SitusCity ? `, ${p.SitusCity}` : ""} (${p.distanceMeters} m away; owner ${p.Owner ?? "unknown"}; backup generator ${p.BackupGenerator === "Y" ? "yes" : "not recorded"})`));

        if (nearestGauge) {
          lines.push("", "## Nearest creek gauge", gaugeLine(nearestGauge).replace("- ", `- ${nearestGauge.distanceKm} km away: `));
        }

        lines.push("", "Sources: FEMA National Flood Hazard Layer, Marin County GIS open data, NWS gauges. For an official determination use the FEMA Flood Map Service Center: https://msc.fema.gov/portal/home", DISCLAIMER);
        return lines.join("\n");
      });
    })
  );

  server.registerTool(
    "marin_flood_history",
    {
      title: "Marin flood insurance claims and disaster history",
      description: `Past flooding in Marin from FEMA open data: National Flood Insurance Program claims (counts and dollars paid, by year and zip code) and federal disaster declarations for floods and storms.

Claims are FEMA's anonymized records, summarized by year and zip code; this tool never identifies individual properties. Only insured losses appear, so claims undercount actual flooding.

Examples: "How many flood claims has Corte Madera had?" -> zip 94925. "What were the worst flood years in Marin?" -> no zip, since_year 1978.`,
      inputSchema: z.strictObject({
        zip: z.string().regex(/^94\d{3}$/).optional().describe("Marin zip code, e.g. '94925' (Corte Madera). Omit for the whole county."),
        since_year: z.number().int().min(1978).max(2100).default(2000).describe("Earliest year of loss to include"),
        response_format: formatArg
      }),
      annotations: READ_ONLY
    },
    audited("marin_flood_history", async ({ zip, since_year, response_format }, ctx) => {
      const signal = ctx.mcpReq.signal;
      const [claims, declarations] = await Promise.all([settle(nfipClaims(zip, since_year, signal)), settle(floodDeclarations(since_year, signal))]);
      const data = {
        claims: claims.ok ? { ...claims.value, byZip: claims.value.byZip.slice(0, 20) } : { error: claims.error },
        declarations: declarations.ok ? declarations.value : { error: declarations.error }
      };
      const money = (n: number) => `$${n.toLocaleString("en-US")}`;
      return respond(response_format, data, () => {
        const lines = ["# Marin flood history", ""];
        lines.push("## Flood insurance claims (FEMA NFIP)");
        if (!claims.ok) lines.push(`Could not load: ${claims.error}`);
        else {
          const c = claims.value;
          lines.push(`**${c.totalClaims.toLocaleString("en-US")} claims**, ${money(c.totalPaidDollars)} paid (${c.filter}). Most recent loss: ${c.mostRecentLoss ?? "none"}.`, "");
          const topYears = [...c.byYear].sort((a, b) => b.claims - a.claims).slice(0, 8);
          if (topYears.length) lines.push("Biggest years by claims:", "", "| Year | Claims | Paid |", "|---|---|---|", ...topYears.map(y => `| ${y.year} | ${y.claims} | ${money(y.paidDollars)} |`), "");
          if (!zip && c.byZip.length) lines.push("Top zip codes:", "", "| Zip | Claims | Paid |", "|---|---|---|", ...c.byZip.slice(0, 10).map(z => `| ${z.zip} | ${z.claims} | ${money(z.paidDollars)} |`), "");
        }
        lines.push("## Federal disaster declarations for Marin County (floods and storms, countywide)");
        if (!declarations.ok) lines.push(`Could not load: ${declarations.error}`);
        else if (declarations.value.length === 0) lines.push(`None since ${since_year}.`);
        else lines.push(...declarations.value.map(d => `- ${d.date}: ${d.title} (DR-${d.number}, ${d.type})`));
        lines.push("", "Source: OpenFEMA (fema.gov/about/openfema). Claims reflect insured losses only.");
        return lines.join("\n");
      });
    })
  );

  server.registerTool(
    "marin_flood_resources",
    {
      title: "Official Marin flood links",
      description: `Curated official links for Marin flood response: AlertMarin sign-up, the county emergency portal, how to report flooding, the county FloodSense sensor dashboard, Flood Control District gauges, road closures, NWS forecasts and FEMA flood maps.

Use this whenever someone needs to act (sign up for alerts, report flooding, check road closures) rather than just know conditions. The county's own pages and FloodSense sensors are not machine-readable yet, so this server links to them instead of reading them.`,
      inputSchema: z.strictObject({ response_format: formatArg }),
      annotations: { ...READ_ONLY, openWorldHint: false }
    },
    audited("marin_flood_resources", async ({ response_format }) => {
      const data = { lastChecked: "2026-12-08", resources: FLOOD_RESOURCES };
      return respond(response_format, data, () =>
        ["# Marin flood resources", "", ...FLOOD_RESOURCES.map(r => `- **${r.title}**: ${r.url}. ${r.use}`), "", `_Links last checked ${data.lastChecked}._`].join("\n")
      );
    })
  );
}
