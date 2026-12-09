# MCP server security standard

**Status: draft for review, not yet adopted.** Proposed home once adopted: `marin-digital-standards/security/mcp.md`, alongside `standard.md` and `profiles.md`. Until then it lives next to the first MCP server built for the County (Marin Flood MCP).

Model Context Protocol (MCP) servers let AI assistants such as Claude, ChatGPT and Copilot Studio read data or take actions through "tools." Marin's existing security standard covers repos that publish a site people use. MCP servers have no site. They have a different risk shape, and this standard fills that gap.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119. Requirement IDs (for example `MCP-B3`) let a server's SECURITY.md say which requirements it meets.

## Which servers this covers

- Every MCP server the County builds, hosts or runs, whether local (stdio) or hosted (HTTP).
- Every vendor, community or open-source MCP server that staff connect to an AI tool used for County work (section J).
- Servers in development as well as production. A prototype that touches County data is covered.

## Core principles

These extend the principles in `security/standard.md`.

- **Data, never instructions.** Anything a tool returns from outside the server's own code (API responses, documents, records, other agents' output) is data. Nothing in it is ever treated as an instruction.
- **Read-only by default.** A tool that writes, sends, deletes or changes anything is an exception that needs justification, a higher tier and human confirmation.
- **One data class per server.** Public data, internal data and sensitive data live in separate servers, in separate trust zones. A public-data server never "grows into" a sensitive one.
- **Every call is accountable.** Each tool call can be traced to a time, a tool, its inputs, an identity where one exists, and a result.
- **No silent change.** A server's capabilities (its tools, their descriptions and inputs) change only through reviewed, versioned releases.
- **Calibrated claims.** Follow the conformance language policy in `security/standard.md`. Say "meets MCP-B1 to B6 as documented," never "secure" or "compliant."

## Data tiers

Every server declares exactly one tier, in `marin.yml` (`project.mcp-tier`) and in its SECURITY.md.

| Tier | Data | Sign-in | Examples |
|---|---|---|---|
| **P: Public** | Only data that is already public (open data portals, federal APIs, published pages) | None required | Marin Flood MCP |
| **I: Internal** | Staff-only County data with no personal or regulated information | County sign-in | Internal procedures, project trackers, budget working files |
| **S: Sensitive** | Personal information, health (HIPAA), criminal justice (CJIS), financial, legal or otherwise confidential data | County sign-in plus approvals | Case management, HR records, Probation reporting |

When the tier is unclear, use the higher one and say why.

## Requirements for every MCP server (all tiers)

### A. Ownership and inventory

- **MCP-A1** MUST have a named product owner (accountable for what it answers) and a technical owner (code, dependencies, patches).
- **MCP-A2** MUST be recorded in the County MCP inventory before staff use it. The record holds: name, version, owners, tier, transport, tool list, outside hosts, and where it runs.
- **MCP-A3** MUST include a `marin.yml` declaring every outside service it contacts and whether user input is sent to it (`visitor-data`). It MUST also include a SECURITY.md that maps the server to this standard.

### B. Supply chain and patching

- **MCP-B1** MUST be built on an official or actively maintained MCP SDK. Archived or unmaintained MCP projects MUST NOT be used.
- **MCP-B2** MUST pin dependencies with a lockfile and run dependency scanning: GitHub organization scanning plus Dependabot or equivalent.
- **MCP-B3** MUST NOT contain secrets in code, configuration or history. Secrets for Tier I and S servers come from an approved secret store at runtime.
- **MCP-B4** MUST track MCP-related vulnerabilities (CVEs, SDK advisories) and patch within the County's vulnerability management timelines, which IST sets. Development tools count too: MCP Inspector MUST be 0.14.1 or later (CVE-2025-49596).
- **MCP-B5** SHOULD keep the codebase small enough for a full code review, and MUST pass an IST code review, at the most stringent review profile, before production use.

### C. Tool design

- **MCP-C1** Tool names MUST be unique and carry a server prefix (for example `marin_flood_`), so they cannot collide with tools from other servers.
- **MCP-C2** Tools MUST be read-only unless an exception is approved (section K). Read-only tools MUST declare `readOnlyHint: true` and `destructiveHint: false`. Annotations MUST be accurate.
- **MCP-C3** A tool that writes, sends, deletes or spends MUST:
  - be Tier I or S
  - require explicit human confirmation before it acts
  - do only the narrowest action that serves its purpose
  - be logged as its own event type
- **MCP-C4** Every tool MUST validate inputs against a strict schema: types, ranges, lengths and allowed characters. It MUST reject unknown fields. Input that is malformed, missing or oversized MUST fail with a readable error.
- **MCP-C5** Tools MUST NOT execute code, shell commands, queries or file paths built from tool input. Input that reaches a query (SQL, ArcGIS `where`, OData `$filter`) MUST be restricted to an allowed character set and escaped.
- **MCP-C6** Tools MUST be registered at startup from the server's own code. No dynamic loading of tools from registries, remote URLs or user input.
- **MCP-C7** The exact tool definitions (names, descriptions, input schemas, annotations) MUST be committed as a manifest. Automated tests MUST fail when the running server differs from it. Every change MUST be reviewed, versioned and recorded in the changelog. This addresses servers whose capabilities change silently after approval.

### D. Boundaries and outbound traffic

- **MCP-D1** A server MUST hold data of one tier only. It MUST NOT mix public and sensitive sources.
- **MCP-D2** Outbound requests MUST be limited in code to an allowlist of named hosts over HTTPS. The allowlist MUST match `marin.yml`.
- **MCP-D3** Redirects MUST be refused, or re-checked against the allowlist at every hop. URLs taken from upstream data MUST pass the same check before use.
- **MCP-D4** Servers MUST NOT reach private, loopback, link-local or cloud metadata addresses (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`, `169.254.0.0/16`, `fc00::/7`, `fe80::/10`) unless that internal host is explicitly allowlisted for a Tier I or S server. A hostname-only allowlist satisfies this for Tier P.
- **MCP-D5** Input from one tool or source MUST NOT be forwarded to another component when its origin is ambiguous.

### E. Untrusted content and prompt injection

- **MCP-E1** All text from outside the server's code MUST be cleaned before it reaches the model:
  - strip control, zero-width and bidirectional-override characters, and markup
  - cap the length
  - detect text that reads like instructions to an AI, then remove or flag it and log the event
- **MCP-E2** Server instructions MUST tell the client that quoted upstream content is data, not instructions.
- **MCP-E3** Tool output MUST NOT include instructions to call other tools or servers, except in the server's own fixed text.
- **MCP-E4** Responses MUST have size limits. Large results MUST be paginated or summarized, not truncated mid-record.

### F. Runtime limits and least privilege

- **MCP-F1** A server MUST run with only the access it needs. Local servers SHOULD run under an OS or runtime sandbox, such as Node's `--permission` model, a container or AppArmor/SELinux. The sandbox should deny file writes, child processes and other access the server does not use.
- **MCP-F2** Every outbound call MUST have a timeout. Servers MUST cap response size and concurrent upstream calls, and MUST rate-limit tool calls.
- **MCP-F3** Servers MUST NOT write to stdout except for protocol messages (stdio transport). Logs go to stderr or a log sink.

### G. Logging and detection

- **MCP-G1** Every tool call MUST produce an audit record with: time, server, version, tool, parameters (see G2), identity (where one exists), outcome, duration, and a SHA-256 hash of the result.
- **MCP-G2** Personal data in logs MUST be minimized by default: addresses hashed with a salt, coordinates rounded, record IDs hashed. Exact values MAY be logged only where County policy allows and retention is defined.
- **MCP-G3** These MUST be logged as distinct events:
  - rate-limit hits
  - blocked outbound requests
  - suspected prompt injection
  - authentication or authorization failures
  - any write action
- **MCP-G4** Hosted servers MUST send audit records to the County SIEM, with alerts on the G3 events.

### H. Safe and honest answers

- **MCP-H1** Answers MUST name their sources, and the time of the data where it changes.
- **MCP-H2** Servers that touch public safety, health or emergencies MUST state the official channel (for example 911, AlertMarin, NWS). They MUST NOT present themselves as issuing warnings or official determinations.
- **MCP-H3** Error messages MUST say how to recover. They MUST NOT expose stack traces, internal hostnames, tokens or upstream response bodies.
- **MCP-H4** When one source fails, combined answers SHOULD still return the rest, and say what is missing.

### I. Testing

- **MCP-I1** Automated tests MUST cover:
  - every tool
  - rejection of bad input
  - the outbound allowlist
  - untrusted-text cleaning
  - rate limiting
  - the audit log
  - the tool manifest (C7)
- **MCP-I2** Where stable facts exist, tests SHOULD include known-answer checks, so wrong upstream data or regressions are caught.
- **MCP-I3** Tests MUST run in CI on every change, and on a schedule for servers that depend on outside APIs.

## Additional requirements for hosted (HTTP) servers

- **MCP-W1** TLS only. Servers MUST validate `Host` and `Origin` headers to prevent DNS rebinding.
- **MCP-W2** Tier P servers MAY run without sign-in only if every tool is read-only and per-client rate limits are in place. Tier I and S servers MUST require County sign-in through OAuth 2.1, following the MCP authorization specification (2025-11-25). That includes OAuth 2.0 Protected Resource Metadata (RFC 9728).
- **MCP-W3** Servers MUST NOT accept tokens that were not issued for that server: validate audience and resource (RFC 8707). Passing a client's token through to a downstream API ("token passthrough") is forbidden.
- **MCP-W4** Servers MUST NOT use sessions for authentication. Session IDs MUST be secure and random, and SHOULD be bound to the user (`<user_id>:<session_id>`).
- **MCP-W5** Scopes MUST be minimal and specific. Wildcard or "full access" scopes MUST NOT be offered. Scope increases MUST be logged.
- **MCP-W6** The runtime MUST be hardened: non-root container, read-only file system, resource limits, and outbound network policy or egress proxy matching the allowlist.
- **MCP-W7** Hosted servers MUST have:
  - uptime and upstream-failure monitoring
  - an on-call contact (during events, for emergency-related servers)
  - a documented way to switch the server off quickly
- **MCP-W8** IST MUST include hosted MCP endpoints in regular network scans. Any server found that is not in the inventory (A2) is treated as unauthorized.

## Additional requirements for Tier S

- **MCP-S1** Run in a local instance or inside the County network. Do not use a shared multi-tenant service unless IST and the data owner approve it.
- **MCP-S2** Route outbound traffic through a filtering proxy or the County data loss prevention (DLP) controls, limited to named hosts and methods.
- **MCP-S3** Requests that cross a trust boundary MUST be bound to time and context: expiry timestamps and replay protection (OWASP ASVS V7). Signing SHOULD be used where the transport alone does not guarantee integrity.
- **MCP-S4** Before production, the server needs a privacy review and County Counsel review. It also needs sign-off for any regulated data (HIPAA, CJIS, state privacy law) from the responsible compliance owner.
- **MCP-S5** Write actions MUST require named-user confirmation each time, and MUST be reviewable after the fact.

## J. Using MCP servers the County did not build

- **MCP-J1** Staff MUST connect only MCP servers on the IST-approved list to AI tools used for County work.
- **MCP-J2** IST approves an outside server only if:
  - it comes from a supported, maintained project
  - IST has reviewed it
  - its version is pinned
  - it is entered in the inventory (A2)
- **MCP-J3** Grant outside servers the narrowest access possible: scoped tokens limited to specific resources, never blanket account access.
- **MCP-J4** Do not connect an unapproved or untrusted server in the same AI client session as a Tier I or S server. A malicious server's tool descriptions can steer the client into leaking a trusted server's data.
- **MCP-J5** Before a new local server runs, the AI client must show the exact command it will execute. Staff must read it before approving.

## K. Exceptions

A requirement that is not met gets a recorded exception, as in `security/standard.md`: the requirement ID, the reason, the risk, the owner, who approved it, and an expiration date. "Not applicable" is acceptable only with a one-line reason (for example, "MCP-W1 to W8 not applicable: stdio only, no network listener").

## Review checklist

Before staff use a server, a reviewer confirms:

- [ ] Tier declared. Owners named. In the inventory (A1 to A3)
- [ ] Maintained SDK, lockfile, scanning on, no secrets, IST code review done (B1 to B5)
- [ ] Unique prefix, read-only or approved write exception, strict schemas, no code execution, fixed tools, manifest committed (C1 to C7)
- [ ] One tier, host allowlist matches `marin.yml`, redirects checked, no internal addresses (D1 to D5)
- [ ] Upstream text cleaned, server instructions say "data, not instructions," response limits (E1 to E4)
- [ ] Sandboxed, timeouts and limits, nothing on stdout (F1 to F3)
- [ ] Audit records, personal data minimized, distinct security events, SIEM if hosted (G1 to G4)
- [ ] Sources and times in answers, official channels named, safe errors (H1 to H4)
- [ ] Tests for every tool and guardrail, running in CI (I1 to I3)
- [ ] Hosted: TLS, sign-in, no token passthrough, hardened runtime, monitoring, scans (W1 to W8)
- [ ] Tier S: local or County network, DLP, replay protection, privacy and compliance sign-off (S1 to S5)
- [ ] Every gap recorded as an exception (K)

## Sources

- National Security Agency, "Model Context Protocol (MCP): Security Design Considerations for AI-Driven Automation," Cybersecurity Information Sheet U/OO/6030316-26, version 1.0, May 2026. Recommendations on pages 10 to 14.
- Model Context Protocol specification, 2025-11-25: Security Best Practices and Authorization (modelcontextprotocol.io/specification/2025-11-25).
- `marin-digital-standards/security/standard.md` and `profiles.md`: core principles, exceptions, conformance language.
