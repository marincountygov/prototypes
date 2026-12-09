/**
 * Self-check: starts the built server inside Node's permission sandbox, calls every tool against the live
 * APIs, checks known answers, checks that bad input and rate limits are handled, checks the audit log,
 * and checks the tool manifest. Exits non-zero on any failure.
 * Run with: npm run build && npm run smoke   (SMOKE_VERBOSE=1 prints each answer)
 */
import { strict as assert } from "node:assert";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { committedManifest, currentManifest, MANIFEST_PATH } from "./manifest.js";

const verbose = process.env.SMOKE_VERBOSE === "1";
const root = process.cwd();
const auditLog = join(tmpdir(), `marin-flood-audit-${process.pid}.jsonl`);

/** The same least-privilege launch the README recommends: read its own folder, use the network, nothing else. */
function sandboxed(extraEnv: Record<string, string>, extraFlags: string[] = []): StdioClientTransport {
  return new StdioClientTransport({
    command: "node",
    args: ["--permission", `--allow-fs-read=${root}/`, "--allow-net", ...extraFlags, "dist/index.js"],
    env: { ...getDefaultEnvironment(), ...extraEnv },
    stderr: verbose ? "inherit" : "ignore"
  });
}

const client = new Client({ name: "marin-flood-smoke", version: "1.0.0" });
await client.connect(sandboxed({ MARIN_FLOOD_AUDIT_LOG: auditLog, MARIN_FLOOD_MAX_CALLS_PER_MINUTE: "200" }, [`--allow-fs-write=${auditLog}`]));

let failures = 0;
const textOf = (r: Awaited<ReturnType<typeof client.callTool>>) => (r.content as { type: string; text: string }[]).map(b => b.text).join("\n");

async function check(name: string, args: Record<string, unknown>, test: (text: string, data: Record<string, unknown> | undefined) => boolean, label = "") {
  const started = Date.now();
  const result = await client.callTool({ name, arguments: args });
  const text = textOf(result);
  let ok = false;
  try {
    ok = !result.isError && test(text, result.structuredContent as Record<string, unknown> | undefined);
  } catch {
    ok = false;
  }
  if (!ok) failures++;
  console.error(`${ok ? "PASS" : "FAIL"} ${name} ${label || JSON.stringify(args)} (${Date.now() - started} ms)`);
  if (verbose || !ok) console.error(`${text.slice(0, 4000)}\n${"-".repeat(70)}`);
}

async function rejects(name: string, args: Record<string, unknown>, label: string) {
  const result = await client.callTool({ name, arguments: args });
  const ok = result.isError === true;
  if (!ok) failures++;
  console.error(`${ok ? "PASS" : "FAIL"} rejects ${label}`);
}

// ---- every tool works live ----
await check("marin_flood_situation", {}, t => /Marin flood situation/.test(t));
await check("marin_flood_tide_outlook", { station: "all", start_date: "2026-12-23", days: 4 }, t => /San Francisco/.test(t) && /Point Reyes/.test(t));
await check("marin_flood_creek_status", {}, t => /Corte Madera Creek at Ross/.test(t));
await check("marin_flood_creek_status", { community: "Novato" }, t => /Novato Creek/.test(t) && !/Corte Madera/.test(t));
await check("marin_flood_alerts", {}, t => /NWS alerts for Marin/.test(t));
await check("marin_flood_rain_forecast", { address: "3501 Civic Center Dr, San Rafael", hours: 72 }, t => /expected over the next 72 hours/.test(t));
await check("marin_flood_history", { zip: "94925" }, t => /claims/.test(t));
await check("marin_flood_resources", {}, t => /AlertMarin/.test(t) && /911/.test(t));

// ---- known answers (stable facts; update deliberately if an agency revises them) ----
await check(
  "marin_flood_tide_outlook",
  { station: "9414290", start_date: "2026-12-24", days: 1, response_format: "json" },
  (_t, d) => {
    const s = (d?.stations as { threshold: { feet: number }; tides: { time: string; feet: number }[] }[])[0];
    return s.threshold.feet === 7.04 && s.tides.some(x => x.time === "2026-12-24 10:37" && x.feet === 7.232);
  },
  "known answer: SF flood threshold 7.04 ft, Dec 24 10:37 high tide 7.23 ft"
);
await check(
  "marin_flood_address_profile",
  { address: "201 Shoreline Hwy, Mill Valley", response_format: "json" },
  (_t, d) => {
    const z = d?.femaFloodZone as { zone: string; baseFloodElevationFeet: number; highRisk: boolean };
    return z.zone === "AE" && z.baseFloodElevationFeet === 10 && z.highRisk;
  },
  "known answer: 201 Shoreline Hwy is FEMA Zone AE, BFE 10 ft"
);
await check("marin_flood_address_profile", { latitude: 37.9625, longitude: -122.5555 }, t => /Zone X/.test(t) && /Town of Ross/.test(t), "known answer: downtown Ross is Zone X");
await check(
  "marin_flood_history",
  { zip: "94925", since_year: 2000, response_format: "json" },
  (_t, d) => ((d?.claims as { totalClaims: number }).totalClaims ?? 0) >= 63,
  "known answer: Corte Madera (94925) has at least 63 NFIP claims since 2000"
);

// ---- bad input is rejected with a readable error ----
await rejects("marin_flood_address_profile", { latitude: 37.77, longitude: -122.42 }, "coordinates outside Marin");
await rejects("marin_flood_history", { zip: "10001" }, "non-Marin zip");
await rejects("marin_flood_address_profile", { address: "1 Main St'; DROP TABLE x;--" }, "address with injection characters");
await rejects("marin_flood_tide_outlook", { start_date: "2026-02-30" }, "impossible date");
await rejects("marin_flood_tide_outlook", { start_date: "2035-01-01" }, "date far outside the allowed window");
await rejects("marin_flood_creek_status", { unexpected: true }, "unknown argument");

// ---- JSON mode returns structuredContent ----
const json = await client.callTool({ name: "marin_flood_creek_status", arguments: { response_format: "json" } });
assert.ok(!json.isError && Array.isArray((json.structuredContent as { gauges: unknown[] }).gauges), "JSON mode should return structuredContent.gauges");

await client.close();

// ---- audit log: one entry per call, addresses hashed ----
assert.ok(existsSync(auditLog), "audit log file should exist");
const entries = readFileSync(auditLog, "utf8").trim().split("\n").map(l => JSON.parse(l) as { event: string; tool?: string; params?: { address?: string }; resultSha256?: string });
const calls = entries.filter(e => e.event === "tool_call");
assert.ok(calls.length >= 12, `expected at least 12 audited calls, got ${calls.length}`);
assert.ok(calls.every(c => c.tool), "every audit entry names its tool");
assert.ok(calls.filter(c => c.params?.address).every(c => c.params!.address!.startsWith("sha256:")), "addresses must be logged as hashes");
assert.ok(calls.some(c => c.resultSha256?.length === 64), "results are hashed");
rmSync(auditLog);
console.error(`PASS audit log (${calls.length} tool calls, addresses hashed)`);

// ---- rate limit ----
const limited = new Client({ name: "rate-test", version: "1.0.0" });
await limited.connect(sandboxed({ MARIN_FLOOD_MAX_CALLS_PER_MINUTE: "2" }));
const r1 = await limited.callTool({ name: "marin_flood_resources", arguments: {} });
const r2 = await limited.callTool({ name: "marin_flood_resources", arguments: {} });
const r3 = await limited.callTool({ name: "marin_flood_resources", arguments: {} });
await limited.close();
assert.ok(!r1.isError && !r2.isError && r3.isError === true, "third call within a minute should be rate limited");
console.error("PASS rate limit");

// ---- tool manifest unchanged ----
const committed = committedManifest();
const current = await currentManifest();
if (committed === null) {
  console.error(`FAIL ${MANIFEST_PATH} is missing. Run npm run manifest and commit it.`);
  failures++;
} else if (committed !== current) {
  console.error(`FAIL tool definitions changed since ${MANIFEST_PATH} was committed. Review the change, then run npm run manifest.`);
  failures++;
} else console.error("PASS tool manifest matches");

if (failures) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.error("Smoke test passed");
