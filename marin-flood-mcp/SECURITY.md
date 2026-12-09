# Security

## Report a security issue

Use the MarinOS security contact in [marin-os/.well-known/security.txt](https://github.com/marincountygov/marin-os/blob/main/.well-known/security.txt). Include what you found, how to reproduce it, and its potential impact.

## What this server can and cannot do

- **Reads public data only.** No tool writes, deletes, sends or changes anything (`readOnlyHint: true` on every tool).
- **Contacts eight approved hosts only**, over HTTPS, with redirects refused. The list is `ALLOWED_HOSTS` in [src/http.ts](src/http.ts) and matches `services` in [marin.yml](marin.yml).
- **Has no network listener.** It runs as a local stdio process started by the AI client. There is no port to scan or attack.
- **Holds no secrets.** No API keys, tokens or credentials.
- **Receives personal data only when a user types it:** a street address or coordinates. See "Data handling" below.

## Alignment with NSA guidance

Measured against NSA's Cybersecurity Information Sheet "Model Context Protocol (MCP): Security Design Considerations for AI-Driven Automation" (U/OO/6030316-26, version 1.0, May 2026). The nine recommendations are on pages 10 to 14.

| NSA recommendation | How this server meets it | Status |
|---|---|---|
| **Choose supported MCP projects**; audit code with the most stringent profile; register servers for internal use | Built on the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`), with no third-party MCP servers. Dependencies pinned in `package-lock.json`; `npm audit` reports 0 vulnerabilities (2026-12-08). Small codebase (about 1,800 lines including tests) for IST code review. Registry enrollment comes at hosting. | Done; IST review pending |
| **Design for boundaries**: separate trust zones; group public tools with public data; segregate sensitive data; be careful with dynamic tool discovery; filter outbound traffic | This server is the public-data zone and holds no private data (NSA's own example of a public tool is weather data). Rule in [AGENTS.md](AGENTS.md): never add non-public data here; build a separate server. Tools are registered once at startup with no dynamic discovery. Outbound traffic is limited in code to an allowlist of eight public government hosts, including URLs returned by upstream data. | Done |
| **Validate parameters** against schemas, ranges and context; reject malformed, missing or oversized input; block forwarding of ambiguous input | Strict Zod schemas on every tool (unknown fields rejected). Coordinates limited to Marin; zip codes must be Marin (94xxx); dates must be real and within one year back and two years ahead; addresses limited to 120 characters of letters, numbers and basic punctuation. Address text is stripped again before it reaches the county GIS query, and quotes are escaped. Upstream URLs are checked against the allowlist before use. | Done |
| **Constrain and sandbox tool execution**; least privilege; deny unneeded file and network access | No shell, no file writes, no child processes, no code evaluation. The recommended launch uses Node's permission model (`--permission --allow-fs-read=<server folder> --allow-net`), which denies file writes, child processes, worker threads, native addons and WASI at runtime. When hosted, run as a non-root container with a read-only file system and outbound traffic limited to the eight hosts. | Done locally; container at hosting |
| **Sign and verify messages**: TLS; signatures, expiry and replay protection for sensitive data | Local stdio has no network path to protect. All upstream calls use HTTPS. Every tool is read-only and idempotent, so a replayed request cannot change anything. If the server is hosted, TLS is required. If staff data is ever added, it goes in a separate server with OAuth 2.1, short-lived tokens and request signing. | N/A locally; required at hosting |
| **Filter and monitor output pipelines**: treat outputs as untrusted; length checks, keyword scanning, rate limits; detect indirect prompt injection | All upstream text (NWS alerts, FEMA titles, GIS attributes, geocoder results) passes through `cleanText` in [src/guard.ts](src/guard.ts). It strips HTML, control, zero-width and bidirectional characters, caps length, and removes text that reads like instructions to an AI, logging each removal. Responses are capped at 8 MB from upstream and sized to stay small. The server's instructions tell the client that quoted agency text is data, not instructions. Tool calls are rate limited (30 a minute by default) and upstream calls are capped at 6 at a time. | Done |
| **Instrument for logging and detection**: log every invocation with parameters, identities and result hashes; feed SIEM | Every tool call writes a JSON audit record with time, tool, parameters, outcome, duration and SHA-256 of the result. Rate-limit hits and suspected prompt injection are logged as their own events. Records go to stderr and, if `MARIN_FLOOD_AUDIT_LOG` is set, to a JSON-lines file a SIEM can collect. Identity is the local user under stdio; hosted use adds the authenticated identity. | Done; SIEM at hosting |
| **Track and patch MCP vulnerabilities**; keep an inventory of deployed MCP servers and versions | Dependabot (weekly npm updates) and a CI workflow (build, guard tests, `npm audit`, manifest check). [CHANGELOG.md](CHANGELOG.md) records versions. `tools.manifest.json` records every tool's exact definition, and tests fail if a tool changes without review. This addresses NSA's concern about capabilities changing silently after approval. The README warns that MCP Inspector versions before 0.14.1 have a remote code execution flaw (CVE-2025-49596). | Done; county MCP inventory pending |
| **Scan the network for open or vulnerable MCP servers** | This server opens no port. A hosted version would be listed in the county MCP inventory so scans recognize it as approved. | N/A locally |

NSA also names risks that this design avoids:
- **Arbitrary code execution:** no code is ever evaluated.
- **Over-broad repository access, like the GitHub MCP case:** there are no credentials to over-grant.
- **Tool-name collisions:** every tool has a unique `marin_flood_` prefix and nothing is loaded from registries at runtime.

## Conformance with the Marin MCP security standard

Measured against the draft [Marin MCP server security standard](../MCP-SECURITY-STANDARD.md). This is a self-assessment by the author, not an IST review. **Data tier: P (public).**

| Requirement | Status | Evidence |
|---|---|---|
| MCP-A1 owners | Exception (below) | `marin.yml` owner is TBD |
| MCP-A2 inventory | Exception (below) | No County MCP inventory exists yet |
| MCP-A3 `marin.yml` and SECURITY.md | Meets | `marin.yml` declares all eight services and `visitor-data`; this file |
| MCP-B1 maintained SDK | Meets | Official MCP TypeScript SDK v2.5.0 |
| MCP-B2 lockfile and scanning | Meets as configured | `package-lock.json`; Dependabot config; `npm audit` 0 vulnerabilities (2026-12-08). Organization scanning not checked |
| MCP-B3 no secrets | Meets | The server uses no secrets |
| MCP-B4 vulnerability tracking | Partly | Dependabot weekly; README pins MCP Inspector 0.14.1 or later. IST patch timelines not yet defined |
| MCP-B5 IST code review | Exception (below) | About 1,800 lines including tests |
| MCP-C1 to C7 tool design | Meets | `marin_flood_` prefix; all tools read-only with accurate annotations; no write tools; strict schemas reject unknown fields; address characters limited and escaped before the ArcGIS query; tools fixed at startup; `tools.manifest.json` checked by tests |
| MCP-D1 to D5 boundaries | Meets | Tier P only; `ALLOWED_HOSTS` matches `marin.yml`; redirects refused; upstream URLs re-checked; hostname-only allowlist (no internal addresses reachable) |
| MCP-E1 to E4 untrusted content | Meets | `cleanText` on all upstream text; server instructions say quoted content is data; no tool-call instructions in output; 8 MB upstream cap and capped lists |
| MCP-F1 to F3 runtime | Meets with the recommended launch | Node `--permission` sandbox; timeouts, size, concurrency and rate limits; logs on stderr only |
| MCP-G1 to G3 logging | Meets | Audit record per call with version and result hash; addresses hashed; distinct events for rate limits, blocked egress and suspected injection (no sign-in, so no auth events) |
| MCP-G4 SIEM | Not applicable yet | Local stdio only. Required at hosting |
| MCP-H1 to H4 answers | Meets | Sources and times in answers; 911 and AlertMarin named; errors carry no internals; partial answers when one source fails |
| MCP-I1, I2 tests | Meets | `npm test`: every tool, bad input, allowlist, cleaning, rate limit, audit log, manifest, four known answers |
| MCP-I3 CI | Exception (below) | Workflow written; does not run inside the prototypes folder |
| MCP-W1 to W8 hosted | Not applicable | stdio only, no network listener |
| MCP-S1 to S5 Tier S | Not applicable | Tier P |
| MCP-J1 to J5 outside servers | Not applicable | Uses no other MCP servers |

### Exceptions

| Requirement | Reason | Risk | Owner | Approval | Expires |
|---|---|---|---|---|---|
| MCP-A1 | Prototype; owners not yet assigned | Low: public data, read-only | Author (interim) | Pending | Before any staff pilot |
| MCP-A2 | The County MCP inventory does not exist yet | Low | IST | Pending | When the inventory is created |
| MCP-B5 | IST review not yet requested | Medium until reviewed | Author | Pending | Before any staff pilot |
| MCP-I3 | GitHub runs workflows only at a repository root; this lives in a subfolder of `prototypes` | Low: tests run locally before each change | Author | Pending | When moved to its own repository |

## Data handling

- **What leaves the computer:** an address typed by a user goes to the county address layer and possibly the US Census geocoder. The resulting coordinates go to FEMA, NWS and county GIS. No other personal data is sent anywhere.
- **What is logged:** addresses are logged as salted SHA-256 hashes, and coordinates are rounded to about 1 km. Exact parameters are logged only if `MARIN_FLOOD_AUDIT_FULL_PARAMS=1`, for use where county policy allows it.
- **What is cached:** responses are held in memory only, for 2 minutes (alerts) up to 24 hours (maps and FEMA data), and cleared when the server stops.

## Verify

```bash
npm test
```

`npm test` builds the server, runs the guard tests (prompt-injection stripping, egress allowlist), then runs the smoke test inside the Node permission sandbox. The smoke test covers every tool live, the known answers, rejection of bad input, the audit log, rate limiting and the tool manifest.
