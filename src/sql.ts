import Database from "better-sqlite3";

import { ToolError } from "./errors.js";

export const DEFAULT_MAX_ROWS = 100;
export const HARD_MAX_ROWS = 500;

export interface TableInfo {
  name: string;
  rows: number;
  columns: { name: string; type: string }[];
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
}

/** Remove SQL comments so they cannot hide what a statement starts with. */
export function stripComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?(\*\/|$)/g, " ")
    .replace(/--[^\n]*/g, " ")
    .trim();
}

/**
 * A SQLite database that can only be read.
 *
 * Protection is layered so that no single check has to be perfect:
 * the file is opened read-only, `query_only` is switched on, the text must
 * start with SELECT or WITH, recursive CTEs are refused (they are the easy
 * way to write a query that never ends), the statement must be a single
 * statement that SQLite itself reports as read-only and returning rows, and
 * results are capped.
 */
export class ReadOnlyDatabase {
  private readonly db: Database.Database;

  constructor(readonly file: string) {
    try {
      this.db = new Database(file, { readonly: true, fileMustExist: true });
    } catch (err) {
      throw new Error(
        `Cannot open database "${file}": ${(err as Error).message}. Run "npm run seed" to create the sample database.`,
      );
    }
    this.db.pragma("query_only = ON");
  }

  describe(): TableInfo[] {
    const tables = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[];
    return tables.map(({ name }) => {
      const quoted = `"${name.replaceAll('"', '""')}"`;
      const columns = (this.db.pragma(`table_info(${quoted})`) as { name: string; type: string }[]).map((c) => ({
        name: c.name,
        type: c.type,
      }));
      const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM ${quoted}`).get() as { n: number };
      return { name, rows: n, columns };
    });
  }

  query(sql: string, maxRows = DEFAULT_MAX_ROWS): QueryResult {
    const limit = Math.min(Math.max(1, Math.floor(maxRows)), HARD_MAX_ROWS);
    const body = stripComments(sql);
    if (!/^(select|with)\b/i.test(body)) {
      throw new ToolError(
        "query_rejected",
        "Only SELECT queries are allowed (a WITH ... SELECT is fine). This tool cannot change data.",
      );
    }
    if (/\bwith\s+recursive\b/i.test(body)) {
      throw new ToolError("query_rejected", "Recursive queries are not allowed, because they can run without end.");
    }

    let stmt: Database.Statement;
    try {
      stmt = this.db.prepare(sql);
    } catch (err) {
      const message = (err as Error).message;
      if (/more than one statement/i.test(message)) {
        throw new ToolError("query_rejected", "Send exactly one SELECT statement per call.");
      }
      throw new ToolError(
        "query_failed",
        `SQLite could not run the query: ${message}. Call describe_database to check table and column names.`,
      );
    }
    if (!stmt.reader || !stmt.readonly) {
      throw new ToolError("query_rejected", "Only read-only statements that return rows are allowed.");
    }

    const rows: Record<string, unknown>[] = [];
    let truncated = false;
    try {
      for (const row of stmt.iterate() as Iterable<Record<string, unknown>>) {
        if (rows.length === limit) {
          truncated = true;
          break;
        }
        rows.push(row);
      }
    } catch (err) {
      throw new ToolError("query_failed", `SQLite could not run the query: ${(err as Error).message}.`);
    }
    return { columns: stmt.columns().map((c) => c.name), rows, rowCount: rows.length, truncated };
  }

  close(): void {
    this.db.close();
  }
}
