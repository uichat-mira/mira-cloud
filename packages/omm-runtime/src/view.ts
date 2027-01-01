import { link, lstat, mkdtemp, open, readFile, realpath, rm, unlink } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineExtension, Harness } from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import {
  NodeSqliteDatabase,
  openNodeSqliteDatabase,
} from "@earendil-works/pi-durable/storage/sqlite/node";
import { deliverReport, readReport } from "./delivery.ts";

export type Volume = { directory: string; node: string; volume: string };
export type Space = { id: string; marker: string; node: string; volume: string; active: boolean };
const fail = () => new Error("Private space unavailable");

export async function verifyVolume(v: Volume) {
  const root = await lstat(v.directory);
  const marker = join(v.directory, ".omm-volume");
  if (
    !root.isDirectory() ||
    root.mode & 0o077 ||
    resolve(v.directory) !== (await realpath(v.directory)) ||
    !(await lstat(marker)).isFile() ||
    (await readFile(marker, "utf8")).trim() !== v.volume
  )
    throw fail();
}

async function location(v: Volume, s: Space) {
  await verifyVolume(v);
  if (v.node !== s.node || v.volume !== s.volume || !/^[a-f0-9-]{36}$/.test(s.id)) throw fail();
  return join(v.directory, `space-${s.id}.sqlite`);
}

async function verified(file: string, s: Space) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.mode & 0o077) throw fail();
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const match = db
      .prepare("SELECT 1 FROM omm_space_identity WHERE id=? AND marker=? AND node=? AND volume=?")
      .get(s.id, s.marker, s.node, s.volume);
    if (!match) throw fail();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// The caller serializes provisioning by owner. Only a registered, pending space may
// publish a new file. A crash after publication is recovered by verifying its marker.
export async function ensureSpace(v: Volume, s: Space) {
  const file = await location(v, s);
  if (
    !s.active &&
    !(await lstat(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return undefined;
    }))
  ) {
    const tmp = await mkdtemp(join(v.directory, ".init-"));
    const path = join(tmp, "space.sqlite");
    try {
      await (await open(path, "wx", 0o600)).close();
      const db = new DatabaseSync(path);
      try {
        db.exec(
          "CREATE TABLE omm_space_identity (slot INTEGER PRIMARY KEY CHECK(slot=1),id TEXT,marker TEXT,node TEXT,volume TEXT)",
        );
        db.prepare("INSERT INTO omm_space_identity VALUES(1,?,?,?,?)").run(
          s.id,
          s.marker,
          s.node,
          s.volume,
        );
      } finally {
        db.close();
      }
      const sql = await openNodeSqliteDatabase(path);
      try {
        await SqliteStorage.open(sql);
      } finally {
        await sql.close();
      }
      await link(path, file);
      await unlink(path);
      const dir = await open(v.directory, "r");
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  (await verified(file, s)).close();
}

export async function readOnlySpace(v: Volume, s: Space) {
  if (!s.active) throw fail();
  return verified(await location(v, s), s);
}

export async function exclusive(v: Volume, s: Space) {
  if (!s.active) throw new Error("Inactive space");
  await ensureSpace(v, s);
  // URI mode=rw forbids creation even if the file disappears after validation.
  const uri = pathToFileURL(join(v.directory, `space-${s.id}.sqlite`)).href + "?mode=rw";
  const raw = new DatabaseSync(uri, { timeout: 0 });
  try {
    raw.exec("PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE; COMMIT;");
    if (
      !raw
        .prepare("SELECT 1 FROM omm_space_identity WHERE id=? AND marker=? AND node=? AND volume=?")
        .get(s.id, s.marker, s.node, s.volume)
    )
      throw new Error("Space mismatch");
    return raw;
  } catch (error) {
    raw.close();
    throw error;
  }
}

// Pi initializes storage on open. Use a consistent private copy so a view has
// no path to mutate the original database or advance an overdue task.
export async function snapshot<T>(
  v: Volume,
  s: Space,
  read: (h: Harness, db: DatabaseSync) => Promise<T>,
  held?: DatabaseSync,
) {
  if (!s.active) throw fail();
  const file = await location(v, s);
  const tmp = await mkdtemp(join(v.directory, ".view-"));
  const path = join(tmp, "snapshot.sqlite");
  try {
    const source = held ?? (await verified(file, s));
    try {
      await backup(source, path);
    } finally {
      if (!held) source.close();
    }
    const registry = createRegistry();
    registry.install(defineExtension({ name: "omm", tasks: [deliverReport] }));
    const notes = new DatabaseSync(path);
    const db = new NodeSqliteDatabase(notes);
    let harness: Harness;
    try {
      harness = await Harness.open(
        await SqliteStorage.open(db),
        { registry, models: createModels(), readOnly: true },
        context,
      );
    } catch (error) {
      await db.close();
      throw error;
    }
    try {
      return await read(harness, notes);
    } finally {
      await harness.close(context);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export function viewReport(v: Volume, s: Space, occurrence: string) {
  return snapshot(v, s, (h) => readReport(h, occurrence));
}
