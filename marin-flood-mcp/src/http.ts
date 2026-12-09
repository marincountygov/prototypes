/**
 * One place for every upstream request. Security controls (see SECURITY.md):
 * - Egress allowlist: only the public data hosts listed below can be reached, over HTTPS, with no redirects.
 *   URLs that come from upstream data (for example the NWS forecast link) are checked too.
 * - Timeout, response size cap and a concurrency cap, so one call cannot exhaust the server or an upstream API.
 * - Error messages a model can act on, without echoing upstream bodies.
 */

import { audit } from "./guard.js";

// NWS asks every client to identify itself with contact details. Set MARIN_FLOOD_USER_AGENT in production,
// e.g. "marin-flood-mcp-server/0.2 (digital-services@example.gov)".
const USER_AGENT = process.env.MARIN_FLOOD_USER_AGENT ?? "marin-flood-mcp-server/0.2 (public data prototype)";
const TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT = 6;

/** The only hosts this server may contact. All are public government data services. */
export const ALLOWED_HOSTS = new Set([
  "api.tidesandcurrents.noaa.gov", // NOAA CO-OPS tides and water levels
  "api.weather.gov", // National Weather Service alerts and forecasts
  "api.water.noaa.gov", // NWS National Water Prediction Service gauges
  "hazards.fema.gov", // FEMA National Flood Hazard Layer
  "www.fema.gov", // OpenFEMA
  "geocoding.geo.census.gov", // US Census geocoder
  "services6.arcgis.com", // Marin County GIS open data (ArcGIS Online)
  "services3.arcgis.com" // Marin County GIS open data (ArcGIS Online)
]);

export class UpstreamError extends Error {
  constructor(
    readonly source: string,
    readonly status: number | null,
    message: string
  ) {
    super(message);
  }
}

function statusMessage(source: string, status: number): string {
  switch (status) {
    case 400:
      return `${source} rejected the request (HTTP 400). Check the inputs, for example the date range or coordinates.`;
    case 403:
      return `${source} refused the request (HTTP 403). This source may block automated clients; try again later.`;
    case 404:
      return `${source} has no record for that request (HTTP 404). Check the station, gauge or zone ID.`;
    case 429:
      return `${source} is rate limiting requests (HTTP 429). Wait a minute and try again.`;
    default:
      return status >= 300 && status < 400
        ? `${source} tried to redirect the request, which this server does not follow.`
        : status >= 500
          ? `${source} is having problems (HTTP ${status}). Try again in a few minutes; the other flood tools still work.`
          : `${source} returned HTTP ${status}.`;
  }
}

/** Throws unless the URL is HTTPS to an allowlisted host. */
export function assertAllowed(source: string, url: URL): void {
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) {
    audit({ event: "blocked_egress", source, host: url.hostname.slice(0, 100), protocol: url.protocol });
    throw new UpstreamError(source, null, `Blocked a request to ${url.hostname}: it is not on this server's list of approved data sources.`);
  }
}

// Simple semaphore so a burst of tool calls cannot open unbounded upstream connections
let active = 0;
const waiting: (() => void)[] = [];
async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise<void>(resolve => waiting.push(resolve));
  active++;
}
function release(): void {
  active--;
  waiting.shift()?.();
}

async function readCapped(source: string, response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_RESPONSE_BYTES) throw new UpstreamError(source, response.status, `${source} sent a response larger than this server accepts.`);
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new UpstreamError(source, response.status, `${source} sent a response larger than this server accepts.`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

type CacheEntry = { expires: number; value: unknown };
const cache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 2_000;

/**
 * GET a JSON document from an allowlisted host. `ttlSeconds` caches the parsed body so a burst of
 * tool calls (for example the situation summary) does not hit the same upstream twice.
 */
export async function getJson<T>(source: string, url: string | URL, signal?: AbortSignal, ttlSeconds = 0): Promise<T> {
  const target = new URL(String(url));
  assertAllowed(source, target);
  const key = target.toString();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;

  const signals = [AbortSignal.timeout(TIMEOUT_MS)];
  if (signal) signals.push(signal);

  await acquire();
  let text: string;
  try {
    let response: Response;
    try {
      response = await fetch(key, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json, application/geo+json" },
        redirect: "manual",
        signal: AbortSignal.any(signals)
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new UpstreamError(source, null, `${source} did not respond within 30 seconds. Try again shortly.`);
      }
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new UpstreamError(source, null, `Could not reach ${source}.`);
    }
    if (!response.ok) throw new UpstreamError(source, response.status, statusMessage(source, response.status));
    text = await readCapped(source, response);
  } finally {
    release();
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new UpstreamError(source, null, `${source} returned something that is not JSON.`);
  }
  if (ttlSeconds > 0) {
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
    cache.set(key, { expires: Date.now() + ttlSeconds * 1000, value: body });
  }
  return body as T;
}

/** Build a URL with query parameters, skipping undefined values. */
export function withParams(base: string, params: Record<string, string | number | undefined>): URL {
  const url = new URL(base);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
  return url;
}

/** Run a fetch but turn a failure into a note, so one broken source does not sink a combined answer. */
export async function settle<T>(work: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await work };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { ok: false, error: (error as Error).message };
  }
}
