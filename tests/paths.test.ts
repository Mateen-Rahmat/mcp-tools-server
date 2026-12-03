import fs from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ToolError } from "../src/errors.js";
import { resolveInside } from "../src/paths.js";
import { makeWorkspace } from "./helpers.js";

let ws = makeWorkspace();
afterEach(() => {
  ws = makeWorkspace();
});

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof ToolError) return err.code;
    throw err;
  }
  return "ok";
}

describe("resolveInside", () => {
  it("resolves normal relative paths", () => {
    const p = resolveInside(ws.filesDir, "macros/refund-approved.md");
    expect(p).toBe(fs.realpathSync(path.join(ws.filesDir, "macros", "refund-approved.md")));
    expect(code(() => resolveInside(ws.filesDir, "./macros/../macros/shipping-delay.md"))).toBe("ok");
  });

  it.each([
    ["../secret.txt", "outside_allowed_folder"],
    ["macros/../../secret.txt", "outside_allowed_folder"],
    ["..\\secret.txt", "outside_allowed_folder"],
    ["macros/%2e%2e/x", "not_found"],
    ["/etc/passwd", "invalid_input"],
    ["C:/Windows/win.ini", "invalid_input"],
    [".env", "forbidden"],
    ["macros/.hidden/x", "forbidden"],
    ["macros/refund\0.md", "invalid_input"],
    ["missing.md", "not_found"],
  ])("refuses %j with %s", (input, expected) => {
    expect(code(() => resolveInside(ws.filesDir, input))).toBe(expected);
  });

  it("refuses a symlink that points outside the folder", () => {
    fs.symlinkSync(ws.secret, path.join(ws.filesDir, "link.txt"));
    fs.symlinkSync(ws.root, path.join(ws.filesDir, "escape"));
    expect(code(() => resolveInside(ws.filesDir, "link.txt"))).toBe("outside_allowed_folder");
    expect(code(() => resolveInside(ws.filesDir, "escape/secret.txt"))).toBe("outside_allowed_folder");
  });

  it("allows a symlink that stays inside the folder", () => {
    fs.symlinkSync(path.join(ws.filesDir, "macros"), path.join(ws.filesDir, "templates"));
    expect(code(() => resolveInside(ws.filesDir, "templates/account-locked.md"))).toBe("ok");
  });
});
