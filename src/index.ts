#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadConfig } from "./config.js";
import { createServer, openServices, SERVER_NAME } from "./server.js";

/** Entry point: serve the tools over stdio. Logs go to stderr; stdout carries the protocol. */
async function main(): Promise<void> {
  const config = loadConfig();
  const services = openServices(config);
  const server = createServer(services);
  await server.connect(new StdioServerTransport());
  process.stderr.write(
    `${JSON.stringify({ event: "started", server: SERVER_NAME, articles: services.kb.articleCount, ...config })}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`${(err as Error).message}\n`);
  process.exit(1);
});
