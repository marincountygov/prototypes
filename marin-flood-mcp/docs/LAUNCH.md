# Launch guide

What has to be true before this server is used beyond a demonstration, and who signs off. Status as of 2026-12-08.

## Stage 1: Staff pilot on staff computers (local, stdio)

| Item | Owner | Status |
|---|---|---|
| Name a product owner (accountable for answers and scope) and a technical owner (code, dependencies, patches) | Digital, Innovation and Transformation | Open |
| IST security review of the code and this SECURITY.md, using its most stringent review profile, as NSA recommends | IST | Open |
| Approve the AI clients staff may connect it to (for example Claude Code, Claude Desktop, Copilot Studio) | IST, AI governance | Open |
| Confirm safety language with Emergency Management and Communications: the 911 line, AlertMarin, "informs, does not warn" | Emergency Management, Communications | Open |
| Confirm the curated links in `src/marin.ts` are current and are the ones the county wants shared | Communications, Public Works | Draft done |
| Confirm the audit logging policy: addresses hashed by default, where log files are kept, how long they are retained | IST, County Counsel | Proposed |
| Confirm NWS User-Agent contact details (`MARIN_FLOOD_USER_AGENT`) | Technical owner | Open |
| Run `npm test` and record the result and date in CHANGELOG.md | Technical owner | Passing 2026-12-08 |
| Launch with the sandboxed command in the README | Each user | Documented |
| Add to the county inventory of MCP servers (name, version, owner, data classification: public) | IST | Open |

## Stage 2: Hosted for staff (Streamable HTTP, sign-in)

Everything in stage 1, plus:

| Item | Owner |
|---|---|
| Hosting decision: where it runs and who operates it | Digital, Innovation and Transformation, IST |
| Container: non-root user, read-only file system, outbound traffic limited to the eight hosts in `ALLOWED_HOSTS`, resource limits | IST |
| TLS, staff sign-in (OAuth 2.1 through the county identity provider), Host and Origin checks | IST |
| Audit log shipped to the county SIEM, with alerts for rate-limit spikes, blocked egress and suspected prompt injection | IST |
| Uptime and upstream-failure monitoring, plus an on-call contact for storm events | Technical owner |
| Incident plan: how to switch the server off and tell users when an upstream source is wrong | Product owner |
| Dependabot updates reviewed weekly; patch window for security advisories | Technical owner |

## Stage 3: Public (residents' own AI tools or a county assistant)

Everything in stage 2, plus:

| Item | Owner |
|---|---|
| County Counsel review of disclaimers and data-use terms | County Counsel |
| Accessibility and plain-language review of tool output | Digital standards |
| Spanish (and other language) support for the safety lines and key terms | Communications, language access |
| Public rate limits per client; abuse handling | IST |
| Listing in the official MCP registry and AI connector directories, with the county named as publisher | Product owner |
| Published accuracy checks (the known-answer tests) and a feedback path | Product owner |
| Decide whether anonymized question logs are published as service insights | Product owner, County Counsel |

## Phase 2 data (needs department access)

| Source | Needed | Owner |
|---|---|---|
| FloodSense sensors (Hohonu) | Read-only API key | Office of Climate and Sustainability |
| Flood Control District gauges (OneRain) | Public feed or read-only key | Public Works |
| County flood pages, sandbag sites, road closures | IST allowlist or Drupal JSON:API | IST, Communications |

## Go or no-go questions

1. Does every answer show its source and time? (Yes in the current build.)
2. Can the server reach anything other than the eight approved hosts? (No: the code and tests enforce it.)
3. Can it change anything anywhere? (No: every tool is read-only.)
4. Would a wrong upstream value be caught or flagged? (Partly. Answers show their sources, and the known-answer tests catch regressions, but there is no live cross-check yet.)
5. Is there a named person to call during a storm if it misbehaves? (Not yet. This blocks stage 2.)
