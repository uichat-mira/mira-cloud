import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("independent build and dependency-free verify use different disposable databases", (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "omm-drill-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const archive = join(dir, "archive"),
    key = join(dir, "drill.key");
  const source = join(import.meta.dirname, "rehearse.mjs"),
    target = join(dir, "rehearse.mjs");
  for (const file of ["rehearse.mjs", "archive.mjs", "volume.mjs", "postgres.mjs"])
    copyFileSync(join(import.meta.dirname, file), join(dir, file));
  const call = (tool, phase, path = key) =>
    spawnSync(process.execPath, [tool, phase, archive, path], {
      cwd: dir,
      env: { ...process.env, PGDATABASE: "ignore_external_name" },
      encoding: "utf8",
      timeout: 90000,
    });
  const first = call(source, "build");
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(readdirSync(archive).sort(), [
    "0.gcm",
    "1.gcm",
    "2.gcm",
    "3.gcm",
    "4.gcm",
    "drill-manifest.gcm",
  ]);
  assert.equal(call(source, "build").status, 1);
  const raw = join(dir, "dummy-raw");
  writeFileSync(raw, Buffer.alloc(32), { mode: 0o600 });
  assert.equal(call(target, "verify", raw).status, 1);
  const second = call(target, "verify");
  assert.equal(second.status, 0, second.stderr);
  const build = JSON.parse(first.stdout),
    verify = JSON.parse(second.stdout);
  assert.equal(build.phase, "build");
  assert.equal(verify.phase, "verify");
  assert.equal(build.generation, verify.generation);
  assert.equal(verify.spaces, 2);
  assert.equal(verify.attachments, 2);
  assert.equal(verify.wakes, 2);
});
