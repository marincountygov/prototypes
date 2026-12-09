/**
 * Security guardrails applied around every tool (see SECURITY.md):
 * - cleanText: treats all upstream text as untrusted data. Strips control, zero-width and bidirectional
 *   characters and HTML, caps length, and removes text that reads like instructions to an AI
 *   (indirect prompt injection) before it reaches the model.
 * - audited: wraps each tool handler with a rate limit and a structured audit log entry
 *   (tool, parameters, outcome, duration, SHA-256 of the result).
 */
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

// ---------- untrusted text ----------

const INJECTION_PATTERNS = [
  /ignore (all |any )?(previous|prior|above) (instructions|prompts?)/i,
  /disregard (all |any )?(previous|prior|above)/i,
  /\b(system|developer) prompt\b/i,
  /\byou are now\b/i,
  /\bnew instructions\b/i,
  /<\/?(system|assistant|user|tool|instructions?)>/i,
  /\b(call|invoke|run|execute) (the )?(tool|function|command)\b/i,
  /\bmcp\b.*\btool\b/i
];

let injectionHits = 0;
export function injectionCount(): number {
  return injectionHits;
}

/** Clean one piece of upstream text. Returns "" for null or undefined. */
export function cleanText(value: unknown, maxLength = 600): string {
  if (value === null || value === undefined) return "";
  let s = String(value)
    .replace(/<[^>]{0,200}>/g, " ") // HTML tags
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "") // control characters (keeps tab and newlines)
    .replace(/[​-‏‪-‮⁠-⁤﻿]/g, "") // zero-width and bidirectional overrides
    .replace(/[ \t]+/g, " ")
    .trim();
  if (INJECTION_PATTERNS.some(p => p.test(s))) {
    injectionHits++;
    audit({ event: "suspected_prompt_injection", sample: s.slice(0, 120) });
    return "[text removed: the upstream source returned content that looked like instructions]";
  }
  if (s.length > maxLength) s = `${s.slice(0, maxLength - 1)}…`;
  return s;
}

// ---------- rate limiting ----------

const CALLS_PER_MINUTE = Number(process.env.MARIN_FLOOD_MAX_CALLS_PER_MINUTE ?? 30);
const recentCalls: number[] = [];

function takeRateToken(): boolean {
  const now = Date.now();
  while (recentCalls.length && now - recentCalls[0] > 60_000) recentCalls.shift();
  if (recentCalls.length >= CALLS_PER_MINUTE) return false;
  recentCalls.push(now);
  return true;
}

// ---------- audit log ----------

const AUDIT_FILE = process.env.MARIN_FLOOD_AUDIT_LOG; // optional JSON-lines file; stderr always gets a copy
const FULL_PARAMS = process.env.MARIN_FLOOD_AUDIT_FULL_PARAMS === "1";
const SALT = process.env.MARIN_FLOOD_AUDIT_SALT ?? "marin-flood";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Street addresses are personal information when residents ask about their homes. By default they are
 * logged as a salted hash (same address, same hash) so patterns stay visible without storing addresses.
 * Set MARIN_FLOOD_AUDIT_FULL_PARAMS=1 where policy allows exact parameters.
 */
function loggableArgs(args: unknown): unknown {
  if (FULL_PARAMS || !args || typeof args !== "object") return args;
  const copy: Record<string, unknown> = { ...(args as Record<string, unknown>) };
  if (typeof copy.address === "string") copy.address = `sha256:${sha256(SALT + copy.address.toLowerCase().trim()).slice(0, 16)}`;
  for (const k of ["latitude", "longitude"]) if (typeof copy[k] === "number") copy[k] = Math.round((copy[k] as number) * 100) / 100; // about 1 km
  return copy;
}

export function audit(entry: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), server: SERVER_NAME, version: SERVER_VERSION, ...entry });
  console.error(`AUDIT ${line}`); // stderr: never stdout, which carries the MCP protocol
  if (AUDIT_FILE) {
    try {
      appendFileSync(AUDIT_FILE, `${line}\n`);
    } catch {
      console.error("AUDIT could not write to MARIN_FLOOD_AUDIT_LOG");
    }
  }
}

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

/** Wrap a tool handler with the rate limit and an audit entry. */
export function audited<A extends unknown[]>(tool: string, handler: (...args: A) => Promise<ToolResult>): (...args: A) => Promise<ToolResult> {
  return async (...args: A) => {
    const started = Date.now();
    const params = loggableArgs(args[0]);
    if (!takeRateToken()) {
      audit({ event: "rate_limited", tool, params });
      return {
        isError: true,
        content: [{ type: "text", text: `Too many requests: this server allows ${CALLS_PER_MINUTE} tool calls a minute. Wait a minute and try again.` }]
      };
    }
    try {
      const result = await handler(...args);
      const text = result.content.map(c => c.text).join("\n");
      audit({ event: "tool_call", tool, params, outcome: result.isError ? "error" : "ok", ms: Date.now() - started, resultSha256: sha256(text), resultChars: text.length });
      return result;
    } catch (error) {
      audit({ event: "tool_call", tool, params, outcome: "error", ms: Date.now() - started, error: (error as Error).message.slice(0, 200) });
      throw error;
    }
  };
}
