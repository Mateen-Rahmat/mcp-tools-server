import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { FileArea, MAX_READ_BYTES } from "../src/files.js";
import { makeWorkspace } from "./helpers.js";

const ws = makeWorkspace();
const area = new FileArea(ws.filesDir);

describe("FileArea", () => {
  it("lists the top level without hidden files", () => {
    const { entries } = area.list();
    expect(entries.map((e) => e.path)).toEqual(["macros", "playbooks", "reports"]);
  });

  it("lists recursively with sizes", () => {
    const { entries } = area.list("", true);
    const csv = entries.find((e) => e.path === "reports/weekly-ticket-volume.csv");
    expect(csv?.type).toBe("file");
    expect(csv?.bytes).toBeGreaterThan(100);
    expect(entries.some((e) => e.path.includes(".env"))).toBe(false);
  });

  it("reads a text file", () => {
    const file = area.read("playbooks/escalation.md");
    expect(file.content).toContain("Escalate to a team lead");
    expect(file.path).toBe("playbooks/escalation.md");
  });

  it("gives clear errors for folders, large and binary files", () => {
    expect(() => area.read("macros")).toThrow(/is a folder/);
    expect(() => area.list("playbooks/escalation.md")).toThrow(/is a file/);
    fs.writeFileSync(path.join(ws.filesDir, "big.txt"), "x".repeat(MAX_READ_BYTES + 1));
    expect(() => area.read("big.txt")).toThrow(/limit is/);
    fs.writeFileSync(path.join(ws.filesDir, "image.png"), Buffer.from([0x89, 0x50, 0x00, 0x01]));
    expect(() => area.read("image.png")).toThrow(/binary/);
  });

  it("never reads outside the folder", () => {
    expect(() => area.read("../secret.txt")).toThrow(/outside the allowed folder/);
    expect(() => area.read(".env")).toThrow(/Hidden files/);
    expect(() => area.list("..")).toThrow(/outside the allowed folder/);
  });
});
