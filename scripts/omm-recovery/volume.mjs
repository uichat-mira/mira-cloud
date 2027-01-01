import { DatabaseSync } from "node:sqlite";
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const limit = 128 * 1024 * 1024;
export function check(valid) {
  if (!valid) throw new Error("Invalid or incomplete recovery set");
}

export function paths(archive, volume, key) {
  for (const p of [archive, volume, key]) {
    check(p && p !== "/" && p === resolve(p) && dirname(p) === realpathSync(dirname(p)));
  }
  for (const [a, b] of [
    [archive, volume],
    [archive, key],
    [volume, key],
  ])
    check(a !== b && !a.startsWith(b + "/") && !b.startsWith(a + "/"));
}

export function directory(path, privateMode = true) {
  const stat = lstatSync(path);
  check(
    stat.isDirectory() && realpathSync(path) === path && (!privateMode || !(stat.mode & 0o077)),
  );
}
function regular(file, privateMode) {
  const stat = lstatSync(file);
  check(
    stat.isFile() &&
      stat.nlink === 1 &&
      stat.size <= limit + 28 &&
      (!privateMode || !(stat.mode & 0o077)),
  );
}
export function load(path, privateMode = true) {
  regular(path, privateMode);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function put(path, bytes) {
  writeFileSync(path, bytes, { flag: "wx", mode: 0o600, flush: true });
}
export function sync(path) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function validate(inventory) {
  const { spaces, wakes } = inventory;
  check(Array.isArray(spaces) && spaces.length && Array.isArray(wakes));
  const { volume, node } = spaces[0];
  check(uuid.test(volume) && /^[a-z][a-z0-9-]{0,63}$/.test(node));
  const ids = new Set(),
    owners = new Set(),
    pending = new Set();
  for (const row of spaces) {
    check(
      row.active === true &&
        row.volume === volume &&
        row.node === node &&
        uuid.test(row.id) &&
        uuid.test(row.marker) &&
        /^[0-9a-f]{64}$/.test(row.owner) &&
        !ids.has(row.id) &&
        !owners.has(row.owner) &&
        typeof row.host_registered === "boolean",
    );
    ids.add(row.id);
    owners.add(row.owner);
    if (row.host_registered) pending.add(row.id);
  }
  for (const wake of wakes) {
    check(
      wake.node === node &&
        wake.writer === null &&
        wake.lease_until === null &&
        pending.delete(wake.space_id),
    );
  }
  check(!pending.size);
  return { ids, volume };
}

function sqlite(path, row, copy) {
  regular(path, true);
  const db = new DatabaseSync(path, { readOnly: true, timeout: 0 });
  try {
    db.exec("PRAGMA trusted_schema=OFF; BEGIN");
    const bytes = db
      .prepare("SELECT page_count*page_size AS n FROM pragma_page_count, pragma_page_size")
      .get().n;
    check(
      bytes > 0 &&
        bytes <= limit &&
        db.prepare("PRAGMA integrity_check").get().integrity_check === "ok",
    );
    check(
      db
        .prepare(
          "SELECT 1 FROM omm_space_identity WHERE slot=1 AND id=? AND marker=? AND node=? AND volume=?",
        )
        .get(row.id, row.marker, row.node, row.volume),
    );
    // Serialize the live read transaction, including committed WAL pages. No
    // intermediate plaintext SQLite backup is created on either filesystem.
    if (copy) return db.serialize();
  } finally {
    db.close();
  }
}

const filename = (id) => "space-" + id + ".sqlite";
function attachment(path, ids) {
  const [base, id, ...parts] = path.split("/");
  check(
    base === "attachments" &&
      ids.has(id) &&
      parts.length > 0 &&
      parts.length <= 12 &&
      parts.every((p) => p && p !== "." && p !== ".." && !/[\\\p{Cc}]/u.test(p)),
  );
}
function walk(root, relative, ids, save) {
  const dir = join(root, relative);
  directory(dir, false);
  for (const name of readdirSync(dir)) {
    const path = relative + "/" + name;
    const file = join(dir, name);
    const parts = path.split("/");
    check(ids.has(parts[1]) && parts.length <= 14);
    if (lstatSync(file).isDirectory()) walk(root, path, ids, save);
    else {
      attachment(path, ids);
      save(path, load(file, false));
    }
  }
}

export function capture(root, inventory, save) {
  const { volume, ids } = validate(inventory);
  const names = new Set(readdirSync(root));
  check(
    names.delete(".omm-volume") &&
      load(join(root, ".omm-volume"), false).toString().trim() === volume,
  );
  for (const row of inventory.spaces) {
    const name = filename(row.id);
    check(names.delete(name));
    for (const suffix of ["-wal", "-shm", "-journal"])
      if (names.delete(name + suffix)) regular(join(root, name + suffix), true);
    save(name, sqlite(join(root, name), row, true));
  }
  if (names.delete("attachments")) walk(root, "attachments", ids, save);
  check(!names.size);
}

export function recover(root, inventory, entries, read) {
  const { volume, ids } = validate(inventory);
  const pending = new Map(inventory.spaces.map((row) => [filename(row.id), row]));
  const dirs = new Set([root]);
  for (const [i, entry] of entries.entries()) {
    const name = entry.name;
    const row = pending.get(name);
    if (row) pending.delete(name);
    else {
      attachment(name, ids);
      let path = root;
      for (const p of name.split("/").slice(0, -1)) {
        path = join(path, p);
        if (!dirs.has(path)) {
          mkdirSync(path, { mode: 0o700 });
          dirs.add(path);
        }
        directory(path);
      }
    }
    const file = join(root, name);
    put(file, read(i));
    if (row) sqlite(file, row, false);
  }
  check(!pending.size);
  put(join(root, ".omm-volume"), volume);
  for (const dir of [...dirs].reverse()) sync(dir);
}
