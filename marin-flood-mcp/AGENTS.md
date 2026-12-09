# Working on Marin Flood MCP

Rules for anyone, human or AI agent, changing this server.

## Standard

Every change must keep this server meeting the [Marin MCP server security standard](../MCP-SECURITY-STANDARD.md) at data tier P. Update the conformance table in SECURITY.md when a requirement's status changes.

## Never

- Add a tool that writes, sends, deletes or changes anything. Every tool stays read-only.
- Add non-public data. Staff-only or personal data belongs in a separate server with sign-in (see SECURITY.md, "Design for boundaries").
- Reach a host that is not in `ALLOWED_HOSTS` (`src/http.ts`), or turn off the redirect block.
- Pass upstream text to the model without `cleanText` (`src/guard.ts`).
- Register a tool without wrapping its handler in `audited(...)`.
- Write to stdout. It carries the MCP protocol; log with `console.error`.
- Remove the safety language (911, AlertMarin, "informs, does not warn") from answers or the server instructions.

## Adding or changing a tool

1. Keep the `marin_flood_` prefix, a clear `title` and `description`, `z.strictObject` inputs with ranges, and read-only annotations.
2. Run `npm run manifest`, review the diff of `tools.manifest.json` and commit it with the change. Reviewers should read that diff: it is exactly what AI clients will see.
3. Add a smoke check, and a known answer if there is a stable one.
4. Update the README tool table and CHANGELOG.md.

## Adding a data source

Follow the steps in [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md): allowlist, `marin.yml` services entry, data sources row, `cleanText`, test.

## Before finishing

```bash
npm test
```

```bash
npm run audit:deps
```

State plainly anything skipped. The smoke test calls live government APIs, so an upstream outage can fail it. Say so rather than weakening the test.
