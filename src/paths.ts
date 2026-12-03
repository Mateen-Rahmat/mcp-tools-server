import fs from "node:fs";
import path from "node:path";

import { ToolError } from "./errors.js";

/**
 * Resolve a client-supplied relative path inside `root`, refusing anything
 * that could escape it.
 *
 * Checks, in order: no NUL bytes, not absolute, no hidden segments (such as
 * `.env` or `.git`), stays inside `root` after `..` is resolved, exists, and
 * still stays inside `root` after symlinks are followed with `realpath`.
 */
export function resolveInside(root: string, relative: string): string {
  if (relative.includes("\0")) {
    throw new ToolError("invalid_input", "Path contains a NUL byte.");
  }
  const cleaned = relative.trim().replaceAll("\\", "/");
  if (cleaned === "" || cleaned === ".") return fs.realpathSync(root);
  if (path.isAbsolute(cleaned) || /^[a-zA-Z]:/.test(cleaned)) {
    throw new ToolError(
      "invalid_input",
      `Use a path relative to the allowed folder, not an absolute path: "${relative}".`,
    );
  }
  const segments = cleaned.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.some((s) => s.startsWith(".") && s !== "..")) {
    throw new ToolError("forbidden", "Hidden files and folders (names starting with '.') are not accessible.");
  }

  const rootReal = fs.realpathSync(root);
  const lexical = path.resolve(rootReal, ...segments);
  if (!isWithin(rootReal, lexical)) {
    throw new ToolError("outside_allowed_folder", `"${relative}" points outside the allowed folder.`);
  }
  if (!fs.existsSync(lexical)) {
    throw new ToolError("not_found", `No file or folder named "${relative}". Use list_files to see what exists.`);
  }
  const real = fs.realpathSync(lexical);
  if (!isWithin(rootReal, real)) {
    throw new ToolError("outside_allowed_folder", `"${relative}" is a link to a location outside the allowed folder.`);
  }
  return real;
}

/** True when `target` is `root` itself or somewhere below it. */
export function isWithin(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
