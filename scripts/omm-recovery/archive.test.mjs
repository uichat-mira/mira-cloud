import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createDrillKey, run } from "./archive.mjs";
import { recover } from "./volume.mjs";

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "recovery-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, "source"),
    output = join(dir, "recovered"),
    archive = join(dir, "archive"),
    key = join(dir, "key");
  const row = {
    id: randomUUID(),
    marker: randomUUID(),
    node: "local",
    volume: randomUUID(),
    active: true,
    host_registered: true,
    owner: "a".repeat(64),
  };
  const wake = { node: row.node, writer: null, lease_until: null, space_id: row.id };
  const inventory = { spaces: [row], wakes: [wake] };
  mkdirSync(input, { mode: 0o700 });
  writeFileSync(key, randomBytes(32), { mode: 0o600 });
  writeFileSync(join(input, ".omm-volume"), row.volume);
  const file = "space-" + row.id + ".sqlite";
  const path = join(input, file);
  writeFileSync(path, "", { mode: 0o600 });
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec(
    "PRAGMA journal_mode=WAL;CREATE TABLE omm_space_identity(slot INTEGER,id TEXT,marker TEXT,node TEXT,volume TEXT)",
  );
  db.prepare("INSERT INTO omm_space_identity VALUES(1,?,?,?,?)").run(
    row.id,
    row.marker,
    row.node,
    row.volume,
  );
  db.exec("CREATE TABLE reports(body TEXT); INSERT INTO reports VALUES('private content')");
  const name = "attachments/" + row.id + "/v1";
  mkdirSync(join(input, name), { recursive: true });
  const attachment = join(name, "sample");
  writeFileSync(join(input, attachment), "sample document");
  const restored = [];
  const pg = {
    snapshot: (save) => save(inventory, Buffer.from("postgres sample")),
    restore: (dump, catalog) => restored.push({ dump: dump.toString(), catalog }),
  };
  return {
    pg,
    input,
    output,
    archive,
    attachment,
    key,
    file,
    row,
    wake,
    inventory,
    restored,
    backup: (path = archive) => run("backup", path, input, key, pg),
    restore: (path = output) => run("restore", archive, path, key, pg),
  };
}

test("encrypted set includes committed WAL pages and versioned files, no plaintext or owner names", async (t) => {
  const f = fixture(t);
  const result = await f.backup();
  const names = readdirSync(f.archive);
  assert.deepEqual(names.sort(), ["0.gcm", "1.gcm", "2.gcm", "manifest.gcm"]);
  for (const name of names) {
    const ciphertext = readFileSync(join(f.archive, name));
    for (const raw of [
      f.row.owner,
      f.row.volume,
      f.file,
      "postgres sample",
      "private content",
      "sample document",
    ])
      assert(!ciphertext.includes(raw));
  }
  assert.equal((await f.restore()).generation, result.generation);
  assert.deepEqual(f.restored, [{ dump: "postgres sample", catalog: f.inventory }]);
  const sql = new DatabaseSync(join(f.output, f.file), { readOnly: true });
  try {
    assert.equal(sql.prepare("SELECT body FROM reports").get().body, "private content");
  } finally {
    sql.close();
  }
  assert.equal(readFileSync(join(f.output, f.attachment), "utf8"), "sample document");
  await assert.rejects(f.backup(), { code: "EEXIST" });
  await assert.rejects(f.restore(), { code: "EEXIST" });
  assert.equal(readFileSync(join(f.output, f.attachment), "utf8"), "sample document");
});

test("wrong key, damage, extra entries and missing files never restore a database or publish a new volume", async (t) => {
  const f = fixture(t);
  await f.backup();
  async function reject() {
    await assert.rejects(f.restore());
    assert.equal(f.restored.length, 0);
    assert(!existsSync(f.output));
  }
  const key = readFileSync(f.key);
  writeFileSync(f.key, randomBytes(32));
  await reject();
  writeFileSync(f.key, key);
  const extra = join(f.archive, "extra");
  writeFileSync(extra, "");
  await reject();
  rmSync(extra);
  const file = join(f.archive, "2.gcm");
  const corrupt = readFileSync(file);
  corrupt[15] ^= 1;
  writeFileSync(file, corrupt);
  await reject();
  rmSync(file);
  await reject();
});

test("source rejects missing wakes, held leases, wrong physical identities and unregistered files", async (t) => {
  const f = fixture(t);
  f.inventory.wakes = [];
  await assert.rejects(f.backup());
  f.inventory.wakes = [f.wake];
  f.wake.writer = randomUUID();
  await assert.rejects(f.backup());
  f.wake.writer = null;
  const marker = f.row.marker;
  f.row.marker = randomUUID();
  await assert.rejects(f.backup());
  f.row.marker = marker;
  writeFileSync(join(f.input, "space-" + randomUUID() + ".sqlite"), "");
  await assert.rejects(f.backup());
  assert(!existsSync(f.archive));
});

test("link, traversal, nested output and permissive key failures cannot overwrite another path", async (t) => {
  const f = fixture(t);
  const link = join(f.input, "attachments", f.row.id, "alias");
  symlinkSync(f.key, link);
  await assert.rejects(f.backup());
  rmSync(link);
  linkSync(join(f.input, f.attachment), link);
  await assert.rejects(f.backup());
  rmSync(link);
  await assert.rejects(f.backup(join(f.input, "nested")));
  const sentinel = readFileSync(f.key);
  assert.throws(() =>
    recover(f.input, f.inventory, [{ name: "attachments/" + f.row.id + "/../../../key" }], () =>
      Buffer.from("replace"),
    ),
  );
  chmodSync(f.key, 0o644);
  await assert.rejects(f.backup());
  assert.deepEqual(readFileSync(f.key), sentinel);
  assert(!existsSync(f.archive));
});

test("synthetic key and authenticated manifest cannot be substituted for a recovery set", async (t) => {
  const f = fixture(t);
  const key = f.key + ".drill";
  createDrillKey(key);
  assert.throws(() => createDrillKey(key), { code: "EEXIST" });
  assert.throws(() => createDrillKey(f.key), { code: "EEXIST" });
  await assert.rejects(run("backup", f.archive, f.input, key, f.pg));
  await assert.rejects(run("backup", f.archive, f.input, f.key, f.pg, { drill: true }));
  await f.backup();
  renameSync(join(f.archive, "manifest.gcm"), join(f.archive, "drill-manifest.gcm"));
  // Even supplying the same random bytes in a test-only envelope cannot
  // authenticate the wrong purpose.
  const envelope = readFileSync(key);
  writeFileSync(key, Buffer.concat([envelope.subarray(0, -32), readFileSync(f.key)]));
  await assert.rejects(run("restore", f.archive, f.output, key, f.pg, { drill: true }));
  assert.equal(f.restored.length, 0);
  assert(!existsSync(f.output));
});
