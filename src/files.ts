import fs from "node:fs";
import path from "node:path";

import { ToolError } from "./errors.js";
import { resolveInside } from "./paths.js";

export const MAX_READ_BYTES = 256 * 1024;
const MAX_LIST_ENTRIES = 500;

export interface FileEntry {
  path: string;
  type: "file" | "folder";
  bytes?: number;
}

/**
 * Read-only access to one folder. Every path goes through `resolveInside`,
 * so `..`, absolute paths, hidden files and symlinks out of the folder are
 * refused before anything is read.
 */
export class FileArea {
  constructor(readonly root: string) {}

  list(folder = "", recursive = false): { entries: FileEntry[]; truncated: boolean } {
    const dir = resolveInside(this.root, folder);
    if (!fs.statSync(dir).isDirectory()) {
      throw new ToolError("invalid_input", `"${folder}" is a file, not a folder. Use read_file to read it.`);
    }
    const rootReal = fs.realpathSync(this.root);
    const entries: FileEntry[] = [];
    const walk = (abs: string) => {
      for (const entry of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith(".") || entries.length >= MAX_LIST_ENTRIES) continue;
        const full = path.join(abs, entry.name);
        const rel = path.relative(rootReal, full).split(path.sep).join("/");
        if (entry.isDirectory()) {
          entries.push({ path: rel, type: "folder" });
          if (recursive) walk(full);
        } else if (entry.isFile()) {
          entries.push({ path: rel, type: "file", bytes: fs.statSync(full).size });
        }
        // Symlinks and other special entries are not listed.
      }
    };
    walk(dir);
    return { entries, truncated: entries.length >= MAX_LIST_ENTRIES };
  }

  read(file: string): { path: string; bytes: number; content: string } {
    const abs = resolveInside(this.root, file);
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      throw new ToolError("invalid_input", `"${file}" is a folder. Use list_files to see what it contains.`);
    }
    if (stat.size > MAX_READ_BYTES) {
      throw new ToolError("too_large", `"${file}" is ${stat.size} bytes; the limit is ${MAX_READ_BYTES}.`);
    }
    const buffer = fs.readFileSync(abs);
    if (buffer.includes(0)) {
      throw new ToolError("invalid_input", `"${file}" looks like a binary file; only text files can be read.`);
    }
    const rel = path.relative(fs.realpathSync(this.root), abs).split(path.sep).join("/");
    return { path: rel, bytes: stat.size, content: buffer.toString("utf8") };
  }
}
