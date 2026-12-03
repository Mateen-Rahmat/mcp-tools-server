import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

import { PACKAGE_ROOT } from "../src/config.js";
import { connectClient, KB_DIR, makeWorkspace, text } from "./helpers.js";

describe("MCP server over the protocol", async () => {
  const { client, logs } = await connectClient();

  it("lists six read-only tools with descriptions", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "describe_database",
      "list_files",
      "query_database",
      "read_file",
      "search_knowledge_base",
      "summarize_article",
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(40);
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }
    const search = tools.find((t) => t.name === "search_knowledge_base")!;
    expect(search.inputSchema.required).toEqual(["query"]);
  });

  it("searches and summarises the knowledge base", async () => {
    const search = await client.callTool({
      name: "search_knowledge_base",
      arguments: { query: "how long do refunds take", limit: 2 },
    });
    const body = JSON.parse(text(search));
    expect(body.results).toHaveLength(2);
    const summary = await client.callTool({
      name: "summarize_article",
      arguments: { path: body.results[0].path, max_sentences: 2 },
    });
    expect(JSON.parse(text(summary)).summary).toHaveLength(2);
  });

  it("lists and reads shared files", async () => {
    const list = await client.callTool({ name: "list_files", arguments: { folder: "macros" } });
    expect(text(list)).toContain("macros/refund-approved.md");
    const read = await client.callTool({ name: "read_file", arguments: { path: "macros/refund-approved.md" } });
    expect(JSON.parse(text(read)).content).toContain("{{order_id}}");
  });

  it("describes and queries the database", async () => {
    const schema = JSON.parse(text(await client.callTool({ name: "describe_database", arguments: {} })));
    expect(schema.tables).toHaveLength(4);
    const result = await client.callTool({
      name: "query_database",
      arguments: {
        sql: "SELECT category, COUNT(*) AS n FROM tickets WHERE status = 'open' GROUP BY category ORDER BY n DESC",
      },
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(text(result)).columns).toEqual(["category", "n"]);
  });

  it("returns actionable errors instead of throwing", async () => {
    const traversal = await client.callTool({ name: "read_file", arguments: { path: "../secret.txt" } });
    expect(traversal.isError).toBe(true);
    expect(text(traversal)).toBe('Error (outside_allowed_folder): "../secret.txt" points outside the allowed folder.');

    const write = await client.callTool({ name: "query_database", arguments: { sql: "DELETE FROM orders" } });
    expect(write.isError).toBe(true);
    expect(text(write)).toMatch(/^Error \(query_rejected\): Only SELECT/);

    expect(logs.filter((l) => l.ok === false).map((l) => l.code)).toEqual(["outside_allowed_folder", "query_rejected"]);
  });

  it("validates input types and ranges", async () => {
    const bad = await client.callTool({ name: "search_knowledge_base", arguments: { query: "refund", limit: 50 } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/limit/);
    const missing = await client.callTool({ name: "read_file", arguments: {} });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toMatch(/path/);
  });
});

describe("stdio entry point", () => {
  it("starts, lists tools and answers a call over stdio", async () => {
    const ws = makeWorkspace();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        "--import",
        "tsx",
        path.join(PACKAGE_ROOT, "src", "index.ts"),
        "--kb",
        KB_DIR,
        "--files",
        ws.filesDir,
        "--db",
        ws.dbPath,
      ],
      cwd: PACKAGE_ROOT,
      stderr: "pipe",
    });
    const client = new Client({ name: "stdio-test", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(6);
    const result = await client.callTool({
      name: "query_database",
      arguments: { sql: "SELECT COUNT(*) AS n FROM customers" },
    });
    expect(JSON.parse(text(result)).rows).toEqual([{ n: 6 }]);
    await client.close();
  });
});
