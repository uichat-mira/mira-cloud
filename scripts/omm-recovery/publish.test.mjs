import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";

test("handoff uses flat USTAR ciphertext, preserves the previous generation and refuses incomplete exports", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "omm-tar-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const archive = join(dir, "archive"),
    output = join(dir, "outgoing"),
    latest = join(output, "latest.tar");
  mkdirSync(archive);
  mkdirSync(output);
  // Keep ownership and filesystem-wide sync out of this unprivileged test.
  // Map GNU cp/mv options to portable equivalents for Darwin.
  const publish = (manifest) =>
    spawnSync(
      "bash",
      [
        "-c",
        `
    chown() { [[ "$1" == "1000:1000" ]]; }
    sync() { [[ "$1" == -f ]]; }
    cp() { command cp -p "$3" "$4"; }
    mv() { command mv -f "$2" "$3"; }
    source "$0"
  `,
        join(import.meta.dirname, "publish.sh"),
        dir,
        output,
        manifest,
      ],
      { encoding: "utf8" },
    );
  for (const file of ["0.gcm", "1.gcm", "drill-manifest.gcm"])
    writeFileSync(join(archive, file), Buffer.alloc(48), { mode: 0o600 });
  const first = publish("drill-manifest.gcm");
  assert.equal(first.status, 0, first.stderr);
  const drill = readFileSync(latest);
  assert.equal(drill.toString("ascii", 257, 265), "ustar\x0000");
  assert.equal(statSync(latest).mode & 0o777, 0o400);
  const list = spawnSync("tar", ["-tf", latest], { encoding: "utf8" });
  assert.deepEqual(list.stdout.trim().split("\n"), ["0.gcm", "1.gcm", "drill-manifest.gcm"]);
  rmSync(join(archive, "drill-manifest.gcm"));
  assert.notEqual(publish("manifest.gcm").status, 0);
  assert.deepEqual(readFileSync(latest), drill);
  writeFileSync(join(archive, "manifest.gcm"), Buffer.alloc(48), { mode: 0o600 });
  const second = publish("manifest.gcm");
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(readFileSync(join(output, "previous.tar")), drill);
  assert.notDeepEqual(readFileSync(latest), drill);
});
