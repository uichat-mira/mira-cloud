import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  lstat,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openPrivateSpace } from "../src/space.ts";
import { ensureSpace, viewReport } from "../src/view.ts";

test("private read neither resumes an overdue task nor accepts a switched or missing space", async (t) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "omm-volume-")));
  t.after(() => rm(directory, { recursive: true }));
  const v = { directory, node: "local", volume: randomUUID() };
  await writeFile(join(directory, ".omm-volume"), v.volume);
  const a = { ...v, id: randomUUID(), marker: randomUUID(), active: false };
  const b = { ...v, id: randomUUID(), marker: randomUUID(), active: false };
  await ensureSpace(v, a);
  await ensureSpace(v, a);
  await ensureSpace(v, b);
  a.active = b.active = true;
  const file = join(directory, "space-" + a.id + ".sqlite"),
    other = join(directory, "space-" + b.id + ".sqlite");
  const occurrence = "morning/1";
  assert.equal(await viewReport(v, a, occurrence), undefined);
  const writer = await openPrivateSpace(directory, a.id, { now: () => 100, onWake: () => {} });
  await writer.schedule({ occurrence, dueAt: 200 });
  await writer.prepare(occurrence, "only for A");
  await writer.close();
  const before = await readFile(file);
  const draft = await viewReport(v, a, occurrence);
  assert.equal(draft?.status, "ready");
  assert.equal(draft?.body, null);
  assert.deepEqual(await readFile(file), before);
  const delivery = await openPrivateSpace(directory, a.id, { now: () => 300, onWake: () => {} });
  await delivery.cancel(occurrence);
  await delivery.close();
  assert.equal((await viewReport(v, a, occurrence))?.body, "only for A");
  assert.equal(await viewReport(v, b, occurrence), undefined);
  await assert.rejects(viewReport(v, { ...a, marker: b.marker }, occurrence));
  await assert.rejects(ensureSpace({ ...v, node: "other" }, a));
  await rename(file, file + ".held");
  await assert.rejects(ensureSpace(v, a));
  await assert.rejects(lstat(file), { code: "ENOENT" });
  await symlink(other, file);
  await assert.rejects(viewReport(v, a, occurrence));
  await rm(file);
  await rename(other, file);
  await assert.rejects(viewReport(v, a, occurrence));
  await writeFile(join(directory, ".omm-volume"), randomUUID());
  await assert.rejects(ensureSpace(v, a));
});
