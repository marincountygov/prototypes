# Marin Flood MCP

An MCP server that lets Claude, or any MCP-capable AI assistant, answer flood questions about Marin County from official public data. Example questions: "Is anything flooding in Marin right now?", "How high will the Dec 24 king tide get?", "Is 201 Shoreline Hwy in a flood zone?"

- **Status:** Alpha prototype, the first MCP server in MarinOS
- **Audience:** Staff
- **Data:** Public only (NOAA, NWS, FEMA, US Census, Marin County GIS), with no API keys and no county systems
- **Brief:** [PROJECT-BRIEF.md](PROJECT-BRIEF.md). Security: [SECURITY.md](SECURITY.md), measured against the draft [Marin MCP server security standard](../MCP-SECURITY-STANDARD.md) (data tier P). Launch checklist: [docs/LAUNCH.md](docs/LAUNCH.md). Sources: [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md)

It informs; it does not warn. Every answer names its sources and points to 911 and AlertMarin.

## Tools

All tools are read-only.

| Tool | Answers | Data |
|---|---|---|
| `marin_flood_situation` | "Is anything flooding?" Countywide snapshot: alerts, creeks near flood stage, next 3 days of high tides vs the flood threshold, current surge, 48-hour rain | All below |
| `marin_flood_tide_outlook` | King tide dates and heights at San Francisco, Richmond and Point Reyes vs flood thresholds, plus how far water is running above the tide tables | NOAA CO-OPS |
| `marin_flood_creek_status` | Stage and flood category for the 17 NWS gauges in Marin | NWS National Water Prediction Service |
| `marin_flood_alerts` | Active NWS alerts covering Marin, with NWS instructions | api.weather.gov |
| `marin_flood_rain_forecast` | Forecast rain for an address, compared with the 10-year and 100-year storm depths for that spot | NWS, Marin hydrology layers |
| `marin_flood_address_profile` | FEMA flood zone, county sea level rise scenarios, jurisdiction, supervisor, nearby pump stations, nearest creek gauge | FEMA NFHL, Marin County GIS |
| `marin_flood_history` | Flood insurance claims by year and zip, and federal flood disaster declarations | OpenFEMA |
| `marin_flood_resources` | Official links: AlertMarin, report flooding, FloodSense, road closures, NWS, FEMA maps | Curated list |

Answers come as Markdown by default, or as structured JSON with `response_format: "json"`. The exact tool definitions are in [tools.manifest.json](tools.manifest.json).

## Set up

Needs Node 24 or newer; tested on Node 26.

```bash
npm install
```

```bash
npm test
```

`npm test` builds the server, runs the guard tests, then runs the smoke test inside the Node permission sandbox. The smoke test calls every tool against the live APIs and checks known answers, rejection of bad input, the audit log, the rate limit and the tool manifest. Add `SMOKE_VERBOSE=1` to print each answer.

## Connect it (sandboxed)

Run the server with Node's permission model, so it can read only its own folder and use the network. No file writes, child processes or workers. Replace `/path/to/marin-flood-mcp` with where you cloned it.

Claude Code:

```bash
claude mcp add marin-flood -- node --permission --allow-fs-read=/path/to/marin-flood-mcp/ --allow-net /path/to/marin-flood-mcp/dist/index.js
```

Claude Desktop (`claude_desktop_config.json`, under Settings > Developer > Edit Config):

```json
{
  "mcpServers": {
    "marin-flood": {
      "command": "node",
      "args": ["--permission", "--allow-fs-read=/path/to/marin-flood-mcp/", "--allow-net", "/path/to/marin-flood-mcp/dist/index.js"]
    }
  }
}
```

Then ask a flood question in a new conversation. Name the server ("use the marin-flood tools") if the assistant answers from memory.

To explore the tools by hand, use MCP Inspector 0.14.1 or later. Earlier versions have a remote code execution flaw (CVE-2025-49596).

```bash
npx @modelcontextprotocol/inspector@latest node dist/index.js
```

## Settings

| Variable | Default | Purpose |
|---|---|---|
| `MARIN_FLOOD_USER_AGENT` | generic | Contact details NWS asks clients to send. Set before hosting |
| `MARIN_FLOOD_AUDIT_LOG` | off | JSON-lines audit file. Needs `--allow-fs-write=<that file>` when sandboxed |
| `MARIN_FLOOD_AUDIT_FULL_PARAMS` | off | `1` logs exact addresses instead of hashes, where policy allows |
| `MARIN_FLOOD_AUDIT_SALT` | built-in | Salt for address hashes. Set a private value when hosted |
| `MARIN_FLOOD_MAX_CALLS_PER_MINUTE` | 30 | Tool-call rate limit |

## How it is built

- TypeScript on the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`), stdio transport.
- `src/marin.ts`: Marin presets (tide stations, the 17 Marin gauges, GIS layers, NWS county code, curated links).
- `src/sources/`: one module per upstream source.
- `src/http.ts`: egress allowlist, timeouts, size and concurrency caps, cache.
- `src/guard.ts`: upstream text cleaning (prompt-injection defense), rate limit, audit log.
- `src/tools.ts`: the eight tools.

## Things to know

- **Thresholds:** San Francisco uses the NWS minor coastal flood threshold (7.04 ft MLLW). Point Reyes uses NOAA's minor high tide flooding level (7.63 ft). Richmond has neither.
- **Surge estimate:** "If today's anomaly holds" adds the current gap between observed and predicted water to coming tides. It is a rough guide for a few days only.
- **Gauge freshness:** readings older than 3 hours are labeled with their age.
- **Claims undercount flooding:** OpenFEMA covers insured losses only, reported by zip and year, never by property.
- **Not yet included:** county FloodSense sensors, Flood District gauges and county flood pages. See [docs/LAUNCH.md](docs/LAUNCH.md).

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
