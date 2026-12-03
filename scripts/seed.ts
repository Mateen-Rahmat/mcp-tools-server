import path from "node:path";
import { fileURLToPath } from "node:url";

import { seedDatabase } from "../src/seed.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = process.argv[2] ?? path.join(root, "data", "support.db");
seedDatabase(target);
console.log(`Sample database written to ${target}`);
