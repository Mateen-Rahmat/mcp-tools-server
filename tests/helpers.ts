import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { PACKAGE_ROOT } from "../src/config.js";
import { seedDatabase } from "../src/seed.js";
import { createServer, openServices, type Services } from "../src/server.js";

export const KB_DIR = path.join(PACKAGE_ROOT, "data", "kb");

/** A temp workspace: a copy of the sample shared folder, a secret next to it, and a fresh database. */
export function makeWorkspace(): { root: string; filesDir: string; dbPath: string; secret: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-tools-"));
  const filesDir = path.join(root, "shared");
  fs.cpSync(path.join(PACKAGE_ROOT, "data", "files"), filesDir, { recursive: true });
  const secret = path.join(root, "secret.txt");
  fs.writeFileSync(secret, "TOP SECRET");
  fs.writeFileSync(path.join(filesDir, ".env"), "API_KEY=do-not-read");
  const dbPath = path.join(root, "support.db");
  seedDatabase(dbPath);
  return { root, filesDir, dbPath, secret };
}

/** Connect an MCP client to a fresh server over an in-memory transport. */
export async function connectClient(): Promise<{
  client: Client;
  services: Services;
  logs: Record<string, unknown>[];
  ws: ReturnType<typeof makeWorkspace>;
}> {
  const ws = makeWorkspace();
  const services = openServices({ kbDir: KB_DIR, filesDir: ws.filesDir, dbPath: ws.dbPath });
  const logs: Record<string, unknown>[] = [];
  const server = createServer(services, (line) => logs.push(line));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, services, logs, ws };
}

/** The text of the first content block of a tool result. */
export function text(result: unknown): string {
  const content = (result as { content: { type: string; text: string }[] }).content;
  return content[0].text;
}
