import fs from "node:fs";

import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { ToolError } from "../src/errors.js";
import { ReadOnlyDatabase, stripComments } from "../src/sql.js";
import { makeWorkspace } from "./helpers.js";

const ws = makeWorkspace();
const db = new ReadOnlyDatabase(ws.dbPath);

function rejected(sql: string): string {
  try {
    db.query(sql);
  } catch (err) {
    if (err instanceof ToolError) return err.code;
    throw err;
  }
  return "ran";
}

describe("ReadOnlyDatabase", () => {
  it("describes tables with columns and row counts", () => {
    const tables = db.describe();
    expect(tables.map((t) => t.name)).toEqual(["customers", "orders", "refunds", "tickets"]);
    const tickets = tables.find((t) => t.name === "tickets")!;
    expect(tickets.rows).toBe(40);
    expect(tickets.columns.map((c) => c.name)).toContain("priority");
  });

  it("runs SELECT and WITH queries", () => {
    const r = db.query("SELECT status, COUNT(*) AS n FROM tickets GROUP BY status ORDER BY status");
    expect(r.columns).toEqual(["status", "n"]);
    expect(r.rows.reduce((sum, row) => sum + (row.n as number), 0)).toBe(40);
    const w = db.query("WITH open AS (SELECT * FROM tickets WHERE status = 'open') SELECT COUNT(*) AS n FROM open;");
    expect(w.rowCount).toBe(1);
  });

  it("caps rows and reports truncation", () => {
    const r = db.query("SELECT * FROM tickets", 5);
    expect(r.rowCount).toBe(5);
    expect(r.truncated).toBe(true);
    expect(db.query("SELECT * FROM customers", 100).truncated).toBe(false);
  });

  it.each([
    "DELETE FROM orders",
    "UPDATE orders SET total_usd = 0",
    "INSERT INTO refunds (order_id, amount_usd, reason, created_at) VALUES ('x', 1, 'y', 'z')",
    "DROP TABLE orders",
    "PRAGMA writable_schema = ON",
    "ATTACH DATABASE '/tmp/x.db' AS x",
    "SELECT 1; DELETE FROM orders",
    "/* SELECT */ DELETE FROM orders",
    "-- SELECT\nDELETE FROM orders",
    "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT n FROM r",
    "WITH x AS (SELECT 1) DELETE FROM orders",
  ])("refuses %j", (sql) => {
    expect(rejected(sql)).toBe("query_rejected");
  });

  it("reports SQLite errors with a hint", () => {
    expect(() => db.query("SELECT nope FROM orders")).toThrow(/describe_database/);
  });

  it("leaves the data unchanged after every refused write", () => {
    const check = new Database(ws.dbPath, { readonly: true });
    const n = check.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number };
    expect(n.n).toBe(24);
    check.close();
    expect(fs.existsSync("/tmp/x.db")).toBe(false);
  });

  it("strips comments before checking the first keyword", () => {
    expect(stripComments("/* a */ -- b\n SELECT 1")).toBe("SELECT 1");
  });
});
