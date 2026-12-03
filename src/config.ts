import path from "node:path";
import { fileURLToPath } from "node:url";

export interface ServerConfig {
  kbDir: string;
  filesDir: string;
  dbPath: string;
}

/** Package root: one level above src/ (tsx) or dist/ (built). */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Resolve folders from command-line flags, then environment variables, then
 * the bundled sample data. Flags: --kb, --files, --db.
 */
export function loadConfig(argv: string[] = process.argv.slice(2), env = process.env): ServerConfig {
  const flag = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const data = path.join(PACKAGE_ROOT, "data");
  return {
    kbDir: path.resolve(flag("kb") ?? env.MCP_KB_DIR ?? path.join(data, "kb")),
    filesDir: path.resolve(flag("files") ?? env.MCP_FILES_DIR ?? path.join(data, "files")),
    dbPath: path.resolve(flag("db") ?? env.MCP_DB_PATH ?? path.join(data, "support.db")),
  };
}
