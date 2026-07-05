/** Keeps src/version.ts in sync with package.json (runs via `npm version` hook and packaging scripts). */
import { readFileSync, writeFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const content = `export const VERSION = "${pkg.version}";\n`;
const target = new URL("../src/version.ts", import.meta.url);

let existing = "";
try {
  existing = readFileSync(target, "utf8");
} catch {
  // file missing, will create
}
if (existing !== content) {
  writeFileSync(target, content);
  console.log(`src/version.ts -> ${pkg.version}`);
}
