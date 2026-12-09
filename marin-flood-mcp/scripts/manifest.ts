/**
 * Tool manifest: the exact name, description, input schema and annotations of every tool.
 * NSA's MCP guidance warns that a trusted server's capabilities can change without anyone noticing.
 * The committed tools.manifest.json makes every change visible in code review:
 * `npm run smoke` fails if the running server differs from it, and `npm run manifest` updates it on purpose.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

export const MANIFEST_PATH = "tools.manifest.json";

export async function currentManifest(): Promise<string> {
  const client = new Client({ name: "manifest", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: getDefaultEnvironment(), stderr: "ignore" }));
  const { tools } = await client.listTools();
  await client.close();
  const shaped = tools
    .map(t => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return `${JSON.stringify(shaped, null, 2)}\n`;
}

export function committedManifest(): string | null {
  try {
    return readFileSync(MANIFEST_PATH, "utf8");
  } catch {
    return null;
  }
}

if (process.argv[1]?.endsWith("manifest.ts")) {
  writeFileSync(MANIFEST_PATH, await currentManifest());
  console.error(`Wrote ${MANIFEST_PATH}. Review the diff before committing: it is the server's public contract.`);
}
