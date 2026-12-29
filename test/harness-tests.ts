// The tests here, by file: what test/all.ts runs.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const testFiles = (): string[] => fs.readdirSync(path.dirname(fileURLToPath(import.meta.url))).filter((f) => f.endsWith(".ts") && !/^(all\.ts|demo\.ts|fake-|harness)/.test(f)).sort();
