import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { capture, check, directory, load, paths, put, recover, sync } from "./volume.mjs";

// A drill key can never be mistaken for a raw 32-byte recovery key. The
// manifest filename is also authenticated, so renaming cannot switch formats.
const drillPrefix = Buffer.from("OMM-SYNTHETIC-DRILL-V1\n");
export function createDrillKey(path, secret = randomBytes(32)) {
  check(secret.length === 32);
  put(path, Buffer.concat([drillPrefix, secret]));
}
function readKey(path, drill) {
  const bytes = load(path);
  if (!drill) return bytes;
  check(bytes.subarray(0, drillPrefix.length).equals(drillPrefix));
  return bytes.subarray(drillPrefix.length);
}
const digest = (data) => createHash("sha256").update(data).digest("hex");
const entry = (i) => String(i) + ".gcm";
const label = (name) => Buffer.from("omm-recovery/v1/" + name);

function seal(key, name, data) {
  check(data.length <= 128 * 1024 * 1024);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(label(name));
  return Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}
function unseal(key, name, data) {
  check(data.length >= 28);
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(label(name));
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]);
}

async function backup(root, volume, key, db, manifest) {
  const generation = randomUUID(),
    createdAt = new Date().toISOString();
  const files = [];
  function add(name, bytes) {
    const file = entry(files.length);
    put(join(root, file), seal(key, generation + "/" + file, bytes));
    files.push({ name, size: bytes.length, sha256: digest(bytes) });
  }
  const inventory = await db.snapshot((catalog, dump) => {
    add("db", dump);
    capture(volume, catalog, add);
    return catalog;
  });
  // The manifest is the commit marker. An interrupted directory without
  // this final authenticated file is never considered a valid backup.
  sync(root);
  const data = { version: 1, generation, createdAt, inventory, files };
  put(join(root, manifest), seal(key, manifest, Buffer.from(JSON.stringify(data))));
  sync(root);
  return data;
}

function restore(root, volume, key, db, manifest) {
  const data = JSON.parse(unseal(key, manifest, load(join(root, manifest))).toString("utf8"));
  const { version, generation, inventory, files } = data;
  check(
    version === 1 &&
      Array.isArray(files) &&
      files[0]?.name === "db" &&
      readdirSync(root).length === files.length + 1,
  );
  const read = (i) => {
    const file = entry(i);
    const bytes = unseal(key, generation + "/" + file, load(join(root, file)));
    check(bytes.length === files[i].size && digest(bytes) === files[i].sha256);
    return bytes;
  };
  recover(volume, inventory, files.slice(1), (i) => read(i + 1));
  sync(dirname(volume));
  db.restore(read(0), inventory);
  return data;
}

export async function run(action, archive, volume, keyFile, db, { drill = false } = {}) {
  const manifest = drill ? "drill-manifest.gcm" : "manifest.gcm";
  check(action === "backup" || action === "restore");
  paths(archive, volume, keyFile);
  const exporting = action === "backup";
  const destination = exporting ? archive : volume;
  directory(exporting ? volume : archive);
  const key = readKey(keyFile, drill);
  check(key.length === 32);
  // Exclusive creation is outside cleanup. A pre-existing tree never belongs to us.
  mkdirSync(destination, { mode: 0o700 });
  try {
    directory(destination);
    sync(dirname(destination));
    const { generation, createdAt, inventory, files } = exporting
      ? await backup(archive, volume, key, db, manifest)
      : restore(archive, volume, key, db, manifest);
    return {
      action,
      generation,
      createdAt,
      spaces: inventory.spaces.length,
      attachments: files.length - 1 - inventory.spaces.length,
      wakes: inventory.wakes.length,
    };
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  } finally {
    key.fill(0);
  }
}
