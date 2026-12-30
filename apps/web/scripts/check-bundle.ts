import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Check actual minified files, including lazy chunks. Vite's size warning
// alone doesn't fail a check and a gzip total can hide an expensive parse.
const limit = 500_000;
const demo = process.argv.includes("--demo");
const root = join(import.meta.dirname, demo ? "../dist-demo" : "../dist");
const assets = join(root, "assets");
const html = readFileSync(join(root, "index.html"), "utf8");
if (
  existsSync(join(root, "new/overnight/index.html")) !== demo ||
  html.replaceAll("&#39;", "'").includes("connect-src 'none'") !== demo ||
  html.includes("omm:demo:v1:theme") !== demo ||
  html.includes("mira-cloud-theme-v1") === demo
) {
  throw new Error("Unexpected workspace HTML or preview route");
}
const chunks = readdirSync(assets, { recursive: true, encoding: "utf8" })
  .filter((path) => /\.m?js$/.test(path))
  .map((path) => ({ path, bytes: statSync(join(assets, path)).size }))
  .sort((a, b) => b.bytes - a.bytes);
const largest = chunks[0];
if (!largest) throw new Error("No built JavaScript found. Run the Web build first.");
const scripts = chunks.map(({ path }) => readFileSync(join(assets, path), "utf8"));
for (const [marker, expected] of [
  ["omm:demo:v1:", demo],
  ["/api/v1/health", !demo],
] as const) {
  if (scripts.some((script) => script.includes(marker)) !== expected) {
    throw new Error("Unexpected workspace boundary for " + marker);
  }
}
const oversized = chunks.filter(({ bytes }) => bytes > limit);
if (oversized.length) {
  const files = oversized.map(({ path, bytes }) => `${path} (${bytes} bytes)`);
  throw new Error(`JavaScript chunks over ${limit} bytes:\n${files.join("\n")}`);
}
console.log(
  `${chunks.length} JavaScript chunks. Largest: ${largest.path} (${largest.bytes} bytes).`,
);
