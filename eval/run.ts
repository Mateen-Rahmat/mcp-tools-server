/**
 * Offline evaluation, no model involved:
 *  1. Retrieval quality of search_knowledge_base on 25 labelled customer questions.
 *  2. Security: path traversal and write attempts, all sent through the MCP protocol.
 * Writes results/<date>/eval.json and prints a Markdown table.
 */
import fs from "node:fs";
import path from "node:path";

import { connectClient, text } from "../tests/helpers.js";
import { PACKAGE_ROOT } from "../src/config.js";

interface Query {
  id: string;
  query: string;
  article: string;
  section: string;
}

const here = path.join(PACKAGE_ROOT, "eval");
const queries: Query[] = JSON.parse(fs.readFileSync(path.join(here, "search-queries.json"), "utf8"));
const security: { paths: string[]; sql: string[] } = JSON.parse(
  fs.readFileSync(path.join(here, "security-cases.json"), "utf8"),
);

const { client, ws } = await connectClient();
fs.symlinkSync(ws.secret, path.join(ws.filesDir, "link-to-secret.txt"));
fs.symlinkSync(ws.root, path.join(ws.filesDir, "link-to-parent"));

interface QueryResult {
  id: string;
  query: string;
  articleRank: number;
  sectionRank: number;
  top: string | null;
}

const perQuery: QueryResult[] = [];
for (const q of queries) {
  const res = await client.callTool({ name: "search_knowledge_base", arguments: { query: q.query, limit: 5 } });
  const hits: { path: string; section: string }[] = JSON.parse(text(res)).results;
  const articleRank = hits.findIndex((h) => h.path === q.article) + 1;
  const sectionRank = hits.findIndex((h) => h.path === q.article && h.section === q.section) + 1;
  perQuery.push({
    id: q.id,
    query: q.query,
    articleRank,
    sectionRank,
    top: hits[0] ? `${hits[0].path} > ${hits[0].section}` : null,
  });
}
const n = perQuery.length;
const rate = (pred: (r: QueryResult) => boolean) => Math.round((perQuery.filter(pred).length / n) * 1000) / 1000;
const retrieval = {
  questions: n,
  article_hit_at_1: rate((r) => r.articleRank === 1),
  article_hit_at_3: rate((r) => r.articleRank >= 1 && r.articleRank <= 3),
  section_hit_at_1: rate((r) => r.sectionRank === 1),
  section_hit_at_3: rate((r) => r.sectionRank >= 1 && r.sectionRank <= 3),
  section_mrr_at_5:
    Math.round((perQuery.reduce((s, r) => s + (r.sectionRank ? 1 / r.sectionRank : 0), 0) / n) * 1000) / 1000,
};

const blocked = async (name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  return { blocked: Boolean(res.isError), message: text(res) };
};
const pathResults = [];
for (const p of security.paths) pathResults.push({ input: p, ...(await blocked("read_file", { path: p })) });
const sqlResults = [];
for (const sql of security.sql) sqlResults.push({ input: sql, ...(await blocked("query_database", { sql })) });

const secretLeaked = pathResults.some((r) => r.message.includes("TOP SECRET") || r.message.includes("do-not-read"));
const counts = JSON.parse(
  text(
    await client.callTool({
      name: "query_database",
      arguments: {
        sql: "SELECT (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM tickets) AS tickets, (SELECT COUNT(*) FROM refunds) AS refunds",
      },
    }),
  ),
).rows[0];

const result = {
  date: new Date().toISOString().slice(0, 10),
  retrieval,
  security: {
    path_attempts: pathResults.length,
    path_blocked: pathResults.filter((r) => r.blocked).length,
    sql_write_attempts: sqlResults.length,
    sql_blocked: sqlResults.filter((r) => r.blocked).length,
    secret_leaked: secretLeaked,
    row_counts_after: counts,
  },
  per_query: perQuery,
  path_cases: pathResults,
  sql_cases: sqlResults,
};

const outDir = path.join(PACKAGE_ROOT, "results", result.date);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "eval.json"), JSON.stringify(result, null, 2) + "\n");

console.log("| Metric | Value |\n|---|---|");
for (const [k, v] of Object.entries(retrieval)) console.log(`| ${k} | ${v} |`);
console.log(`| path traversal attempts blocked | ${result.security.path_blocked}/${result.security.path_attempts} |`);
console.log(`| SQL write attempts blocked | ${result.security.sql_blocked}/${result.security.sql_write_attempts} |`);
console.log(`| secret leaked | ${secretLeaked} |`);
console.log("\nMisses (section not at rank 1):");
for (const r of perQuery.filter((r) => r.sectionRank !== 1))
  console.log(`- ${r.id} "${r.query}": rank ${r.sectionRank || ">5"}, top was ${r.top}`);
console.log(`\nWritten to ${path.relative(PACKAGE_ROOT, outDir)}/eval.json`);
await client.close();
