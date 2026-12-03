/**
 * Scripted walk-through: start the server over stdio, like Claude Desktop
 * does, and make the calls a support assistant would make for one ticket.
 */
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { PACKAGE_ROOT } from "../src/config.js";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", path.join(PACKAGE_ROOT, "src", "index.ts")],
  cwd: PACKAGE_ROOT,
  stderr: "ignore",
});
const client = new Client({ name: "demo", version: "1.0.0" });
await client.connect(transport);

const show = async (name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  const body = (res.content as { text: string }[])[0].text;
  console.log(`\n> ${name} ${JSON.stringify(args)}${res.isError ? "  [error]" : ""}`);
  console.log(body.length > 700 ? `${body.slice(0, 700)}\n  ...` : body);
};

console.log('Ticket: "My order ORD-30004 hasn\'t moved in days. Can I get a refund instead?"');
const { tools } = await client.listTools();
console.log(`\nServer exposes ${tools.length} tools: ${tools.map((t) => t.name).join(", ")}`);

await show("query_database", {
  sql: "SELECT o.id, o.status, o.total_usd, o.placed_at, c.name FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = 'ORD-30004'",
});
await show("search_knowledge_base", { query: "tracking not updated parcel delayed refund", limit: 3 });
await show("summarize_article", { path: "shipping-and-delivery.md", max_sentences: 3, focus: "tracking not updating" });
await show("read_file", { path: "macros/shipping-delay.md" });

console.log("\nGuardrails:");
await show("read_file", { path: "../../package.json" });
await show("query_database", { sql: "UPDATE orders SET status = 'delivered' WHERE id = 'ORD-30004'" });

await client.close();
