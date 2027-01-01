import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEntry } from "../omm-web-entry.mjs";

test("copies only the public bundle and refuses malformed, linked or non-empty release targets", (t) => {
  const base = mkdtempSync(join(tmpdir(), "omm-web-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const input = join(base, "public", "index.html");
  const output = join(base, "private", "index.html");
  mkdirSync(join(base, "public/assets"), { recursive: true });
  mkdirSync(join(base, "public/licenses"));
  writeFileSync(join(base, "public/assets/index-test.js"), "app");
  const html =
    '<script>localStorage.getItem("mira-cloud-theme-v1")</script>' +
    '<script type="module" crossorigin src="/assets/index-test.js"></script><div id="root"></div>';
  writeFileSync(input, html);
  createEntry(input, output);
  assert.equal(readFileSync(input, "utf8"), html);
  assert.equal(
    readFileSync(output, "utf8"),
    html.replace('id="root"', 'id="root" data-workspace="cloud"'),
  );
  assert.equal(readFileSync(join(base, "private/assets/index-test.js"), "utf8"), "app");
  assert.throws(() => createEntry(input, input));
  assert.throws(() => createEntry(input, output));
  assert.throws(() => createEntry(output, join(base, "duplicate/index.html")));
  assert.throws(() => createEntry(input, join(base, "public/sub/index.html")));
  symlinkSync(base, join(base, "link"));
  assert.throws(() => createEntry(input, join(base, "link/index.html")));
  writeFileSync(input, html.replace("mira-cloud-theme-v1", "omm:demo:v1:theme"));
  assert.throws(() => createEntry(input, join(base, "demo/index.html")));
  writeFileSync(input, html + html);
  assert.throws(() => createEntry(input, join(base, "other/index.html")));
});
