import fs from "node:fs";
import path from "node:path";

import { ToolError } from "./errors.js";
import { resolveInside } from "./paths.js";
import { sentences, tokenize } from "./text.js";

export interface Section {
  path: string; // relative to the knowledge base root, with forward slashes
  title: string; // the article's "# " heading
  heading: string; // the section's "## " heading, or the title for the intro
  text: string;
}

export interface SearchHit {
  path: string;
  title: string;
  section: string;
  score: number;
  snippet: string;
}

export interface Summary {
  path: string;
  title: string;
  sections: string[];
  summary: string[];
}

/** Split one Markdown article into sections at "## " and "### " headings. */
export function parseArticle(relPath: string, markdown: string): Section[] {
  const lines = markdown.split(/\r?\n/);
  const titleLine = lines.find((l) => l.startsWith("# "));
  const title = titleLine ? titleLine.slice(2).trim() : path.basename(relPath, ".md");
  const sections: Section[] = [];
  let heading = title;
  let buffer: string[] = [];
  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) sections.push({ path: relPath, title, heading, text });
    buffer = [];
  };
  for (const line of lines) {
    const match = /^(#{2,3})\s+(.*)$/.exec(line);
    if (match) {
      flush();
      heading = match[2].trim();
    } else if (!line.startsWith("# ")) {
      buffer.push(line);
    }
  }
  flush();
  return sections;
}

/**
 * A Markdown knowledge base searched with BM25 over sections.
 *
 * Sections, not whole articles, are the unit of retrieval: a question about
 * locked accounts should land on "Locked accounts", not on the whole security
 * article. The title and heading are indexed with the body, so a query that
 * names the topic ranks that section higher.
 */
export class KnowledgeBase {
  readonly sections: Section[] = [];
  private readonly docTokens: string[][] = [];
  private readonly docFreq = new Map<string, number>();
  private avgLength = 0;

  constructor(readonly root: string) {
    for (const rel of listMarkdown(root)) {
      const markdown = fs.readFileSync(path.join(root, rel), "utf8");
      this.sections.push(...parseArticle(rel, markdown));
    }
    for (const s of this.sections) {
      const tokens = tokenize(`${s.title} ${s.heading} ${s.heading} ${s.text}`);
      this.docTokens.push(tokens);
      for (const t of new Set(tokens)) this.docFreq.set(t, (this.docFreq.get(t) ?? 0) + 1);
    }
    const total = this.docTokens.reduce((n, t) => n + t.length, 0);
    this.avgLength = this.sections.length ? total / this.sections.length : 0;
  }

  get articleCount(): number {
    return new Set(this.sections.map((s) => s.path)).size;
  }

  /** Rank sections for a query; returns at most `limit` hits with a score above zero. */
  search(query: string, limit = 5): SearchHit[] {
    const terms = [...new Set(tokenize(query))];
    if (terms.length === 0) {
      throw new ToolError(
        "invalid_input",
        "The query has no searchable words. Try a few keywords such as 'refund window'.",
      );
    }
    const k1 = 1.5;
    const b = 0.75;
    const n = this.sections.length;
    const scored = this.docTokens.map((tokens, i) => {
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const term of terms) {
        const f = tf.get(term) ?? 0;
        if (!f) continue;
        const df = this.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * tokens.length) / this.avgLength));
      }
      return { i, score };
    });
    return scored
      .filter((s) => s.score > 0)
      .sort((a, b2) => b2.score - a.score)
      .slice(0, limit)
      .map(({ i, score }) => {
        const s = this.sections[i];
        return {
          path: s.path,
          title: s.title,
          section: s.heading,
          score: Math.round(score * 1000) / 1000,
          snippet: bestSentences(s.text, terms, 2).join(" "),
        };
      });
  }

  /**
   * Extractive summary of one article: the most relevant sentences in their
   * original order. Without a focus, the first sentence of each section.
   * No model is involved, so the output is deterministic and never adds facts
   * that are not in the article.
   */
  summarize(relPath: string, maxSentences = 5, focus?: string): Summary {
    const real = resolveInside(this.root, relPath);
    const rel = path.relative(fs.realpathSync(this.root), real).split(path.sep).join("/");
    const sections = this.sections.filter((s) => s.path === rel);
    if (sections.length === 0) {
      throw new ToolError(
        "not_found",
        `"${relPath}" is not a knowledge base article. Use search_knowledge_base to find article paths.`,
      );
    }
    const focusTerms = focus ? tokenize(focus) : [];
    let picked: string[];
    if (focusTerms.length) {
      const all = sections.flatMap((s) => sentences(s.text));
      picked = bestSentences(all.join(" "), focusTerms, maxSentences);
    } else {
      picked = sections
        .map((s) => sentences(s.text)[0])
        .filter(Boolean)
        .slice(0, maxSentences);
    }
    return {
      path: rel,
      title: sections[0].title,
      sections: [...new Set(sections.map((s) => s.heading))],
      summary: picked,
    };
  }
}

/** The `n` sentences that share the most terms with `terms`, kept in document order. */
function bestSentences(text: string, terms: string[], n: number): string[] {
  const termSet = new Set(terms);
  const all = sentences(text);
  const ranked = all
    .map((s, i) => ({ i, s, score: new Set(tokenize(s).filter((t) => termSet.has(t))).size }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, n)
    .sort((a, b) => a.i - b.i);
  return ranked.map((r) => r.s);
}

/** Markdown files under `root`, relative, sorted, skipping hidden entries. */
function listMarkdown(root: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listMarkdown(root, rel));
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(rel);
  }
  return out.sort();
}
