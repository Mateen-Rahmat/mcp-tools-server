import fs from "node:fs";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { ServerConfig } from "./config.js";
import { ToolError } from "./errors.js";
import { FileArea } from "./files.js";
import { KnowledgeBase } from "./kb.js";
import { DEFAULT_MAX_ROWS, HARD_MAX_ROWS, ReadOnlyDatabase } from "./sql.js";

export const SERVER_NAME = "support-tools";
export const SERVER_VERSION = "0.1.0";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

type Log = (line: Record<string, unknown>) => void;
const stderrLog: Log = (line) => process.stderr.write(`${JSON.stringify(line)}\n`);

/**
 * Run a tool body and turn the outcome into an MCP result.
 *
 * Expected failures (ToolError) become `isError` results with a message the
 * model can act on. Anything else is logged in full to stderr but reported to
 * the client only as an internal error, so stack traces and local paths do not
 * leak into the conversation.
 */
function handler<A>(name: string, log: Log, body: (args: A) => unknown) {
  return async (args: A): Promise<CallToolResult> => {
    const started = performance.now();
    const ms = () => Math.round((performance.now() - started) * 10) / 10;
    try {
      const result = body(args);
      log({ tool: name, ok: true, ms: ms() });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      if (err instanceof ToolError) {
        log({ tool: name, ok: false, code: err.code, ms: ms() });
        return { isError: true, content: [{ type: "text", text: `Error (${err.code}): ${err.message}` }] };
      }
      log({ tool: name, ok: false, code: "internal", ms: ms(), error: String(err) });
      return {
        isError: true,
        content: [
          { type: "text", text: "Error (internal): the tool failed unexpectedly. Details are in the server log." },
        ],
      };
    }
  };
}

export interface Services {
  kb: KnowledgeBase;
  files: FileArea;
  db: ReadOnlyDatabase;
}

/** Open the knowledge base, file area and database named in `config`. */
export function openServices(config: ServerConfig): Services {
  for (const [label, dir] of [
    ["Knowledge base", config.kbDir],
    ["Files folder", config.filesDir],
  ] as const) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      throw new Error(`${label} folder not found: ${dir}`);
    }
  }
  return {
    kb: new KnowledgeBase(config.kbDir),
    files: new FileArea(config.filesDir),
    db: new ReadOnlyDatabase(config.dbPath),
  };
}

/** Build the MCP server with all six tools registered. */
export function createServer(services: Services, log: Log = stderrLog): McpServer {
  const { kb, files, db } = services;
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Read-only tools for a customer support team: search and summarise the help-centre knowledge base, " +
        "read files from the support team's shared folder, and run SELECT queries on the orders and tickets database. " +
        "Call describe_database before writing SQL.",
    },
  );

  server.registerTool(
    "search_knowledge_base",
    {
      title: "Search help-centre articles",
      description:
        `Keyword search (BM25) over ${kb.articleCount} help-centre articles, split into sections. ` +
        "Returns the best sections with the article path, section heading, score and a snippet. " +
        "Use the path with summarize_article for more.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe("Keywords or a customer's question, e.g. 'refund window for damaged items'"),
        limit: z.number().int().min(1).max(10).default(5).describe("How many sections to return (1 to 10)"),
      },
      annotations: READ_ONLY,
    },
    handler("search_knowledge_base", log, ({ query, limit }: { query: string; limit: number }) => ({
      query,
      results: kb.search(query, limit),
    })),
  );

  server.registerTool(
    "summarize_article",
    {
      title: "Summarise a help-centre article",
      description:
        "Extractive summary of one article: its section headings and the most relevant sentences, quoted verbatim in order. " +
        "Give a focus (for example the customer's question) to pick sentences about it; without one, the first sentence of each section is used.",
      inputSchema: {
        path: z
          .string()
          .min(1)
          .max(300)
          .describe("Article path as returned by search_knowledge_base, e.g. 'returns-and-refunds.md'"),
        max_sentences: z.number().int().min(1).max(10).default(5),
        focus: z.string().max(300).optional().describe("Optional topic to focus the summary on"),
      },
      annotations: READ_ONLY,
    },
    handler(
      "summarize_article",
      log,
      ({ path, max_sentences, focus }: { path: string; max_sentences: number; focus?: string }) =>
        kb.summarize(path, max_sentences, focus),
    ),
  );

  server.registerTool(
    "list_files",
    {
      title: "List shared support files",
      description:
        "List files and folders in the support team's shared folder (macros, playbooks, reports). " +
        "Paths are relative to that folder; hidden files are not shown and nothing outside the folder is reachable.",
      inputSchema: {
        folder: z
          .string()
          .max(300)
          .default("")
          .describe("Sub-folder to list, relative to the shared folder. Empty for the top level."),
        recursive: z.boolean().default(false),
      },
      annotations: READ_ONLY,
    },
    handler("list_files", log, ({ folder, recursive }: { folder: string; recursive: boolean }) =>
      files.list(folder, recursive),
    ),
  );

  server.registerTool(
    "read_file",
    {
      title: "Read a shared support file",
      description:
        "Read one text file (up to 256 KB) from the support team's shared folder. Use a path from list_files.",
      inputSchema: {
        path: z
          .string()
          .min(1)
          .max(300)
          .describe("File path relative to the shared folder, e.g. 'macros/refund-approved.md'"),
      },
      annotations: READ_ONLY,
    },
    handler("read_file", log, ({ path }: { path: string }) => files.read(path)),
  );

  server.registerTool(
    "describe_database",
    {
      title: "Describe the support database",
      description: "List the tables in the orders and tickets database with their columns and row counts.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    handler("describe_database", log, () => ({ tables: db.describe() })),
  );

  server.registerTool(
    "query_database",
    {
      title: "Run a read-only SQL query",
      description:
        "Run one SQLite SELECT (or WITH ... SELECT) on the orders and tickets database. The database is opened read-only; " +
        `INSERT, UPDATE, DELETE, PRAGMA, multiple statements and recursive queries are refused. Returns at most max_rows rows (default ${DEFAULT_MAX_ROWS}).`,
      inputSchema: {
        sql: z.string().min(1).max(5000).describe("A single SELECT statement"),
        max_rows: z.number().int().min(1).max(HARD_MAX_ROWS).default(DEFAULT_MAX_ROWS),
      },
      annotations: READ_ONLY,
    },
    handler("query_database", log, ({ sql, max_rows }: { sql: string; max_rows: number }) => db.query(sql, max_rows)),
  );

  return server;
}
