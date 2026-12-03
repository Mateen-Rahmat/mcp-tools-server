import { describe, expect, it } from "vitest";

import { ToolError } from "../src/errors.js";
import { KnowledgeBase, parseArticle } from "../src/kb.js";
import { KB_DIR } from "./helpers.js";

const kb = new KnowledgeBase(KB_DIR);

describe("parseArticle", () => {
  it("splits on headings and keeps the title", () => {
    const sections = parseArticle("a.md", "# Title\n\nIntro text.\n\n## First\n\nOne.\n\n### Sub\n\nTwo.\n");
    expect(sections.map((s) => [s.title, s.heading, s.text])).toEqual([
      ["Title", "Title", "Intro text."],
      ["Title", "First", "One."],
      ["Title", "Sub", "Two."],
    ]);
  });
});

describe("KnowledgeBase.search", () => {
  it("loads every article", () => {
    expect(kb.articleCount).toBe(10);
  });

  it("finds the right section first", () => {
    const [top] = kb.search("account locked after failed sign-in attempts");
    expect(top.path).toBe("account-security.md");
    expect(top.section).toBe("Locked accounts");
    expect(top.snippet).toContain("15 minutes");
  });

  it("respects the limit and orders by score", () => {
    const hits = kb.search("refund", 3);
    expect(hits).toHaveLength(3);
    expect(hits[0].score).toBeGreaterThanOrEqual(hits[1].score);
  });

  it("rejects a query with no searchable words", () => {
    expect(() => kb.search("the and of")).toThrow(ToolError);
  });

  it("returns nothing for unrelated words", () => {
    expect(kb.search("xylophone quasar")).toEqual([]);
  });
});

describe("KnowledgeBase.summarize", () => {
  it("returns the first sentence of each section without a focus", () => {
    const s = kb.summarize("account-security.md", 3);
    expect(s.title).toBe("Account and Security");
    expect(s.summary).toHaveLength(3);
    expect(s.summary[0]).toMatch(/^Select "Forgot password"/);
    expect(s.sections).toContain("Deleting your account");
  });

  it("picks focused sentences, quoted verbatim", () => {
    const s = kb.summarize("account-security.md", 2, "backup codes");
    expect(s.summary.join(" ")).toContain("backup codes");
  });

  it("refuses paths outside the knowledge base", () => {
    expect(() => kb.summarize("../package.json")).toThrow(/outside the allowed folder/);
    expect(() => kb.summarize("nope.md")).toThrow(ToolError);
  });
});
