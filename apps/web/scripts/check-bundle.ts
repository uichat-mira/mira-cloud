import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Check actual minified files, including lazy chunks. Vite's size warning
// alone doesn't fail a check and a gzip total can hide an expensive parse.
const limit = 500_000;
const assets = join(import.meta.dirname, "../dist/assets");
const chunks = readdirSync(assets, { recursive: true, encoding: "utf8" })
  .filter((path) => /\.m?js$/.test(path))
  .map((path) => ({ path, bytes: statSync(join(assets, path)).size }))
  .sort((a, b) => b.bytes - a.bytes);
const largest = chunks[0];
if (!largest) throw new Error("No built JavaScript found. Run the Web build first.");
const oversized = chunks.filter(({ bytes }) => bytes > limit);
if (oversized.length) {
  const files = oversized.map(({ path, bytes }) => `${path} (${bytes} bytes)`);
  throw new Error(`JavaScript chunks over ${limit} bytes:\n${files.join("\n")}`);
}
console.log(
  `${chunks.length} JavaScript chunks. Largest: ${largest.path} (${largest.bytes} bytes).`,
);
