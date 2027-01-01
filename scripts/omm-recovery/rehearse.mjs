// Only build needs the app and Pi. Verify runs with Node 24 and PG16 client
// binaries on a clean host. Neither command accepts a database name.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDrillKey, run } from "./archive.mjs";
import { postgres } from "./postgres.mjs";
import { paths, load } from "./volume.mjs";

const { PGHOST, PGPORT, PGUSER, PGPASSWORD, PGPASSFILE, PATH } = process.env;
const root = resolve(import.meta.dirname, "../..");
const pattern = /^omm_drill_(build|verify)_[0-9a-f]{32}$/;

function tool(command, args, env, input) {
  const result = spawnSync(command, args, { env, input, encoding: "utf8", timeout: 60000 });
  if (result.status !== 0) throw new Error(command + " failed during rehearsal");
  return result.stdout.trim();
}

async function temporary(phase, work) {
  const name = "omm_drill_" + phase + "_" + randomBytes(16).toString("hex");
  assert(pattern.test(name));
  const env = {
    PGHOST,
    PGPORT,
    PGUSER,
    PGPASSWORD,
    PGPASSFILE,
    PATH,
    PGDATABASE: name,
    PGCONNECT_TIMEOUT: "10",
  };
  // Only the successful creator can reach cleanup. Never attach to an
  // existing database on a name collision or inherit PGDATABASE/PGSERVICE.
  tool("createdb", ["-w", "--maintenance-db=postgres", "-T", "template0", name], env);
  try {
    const sql = (query) => tool("psql", ["-X", "-qAt", "-w", "-v", "ON_ERROR_STOP=1"], env, query);
    assert.equal(sql("SELECT current_database()"), name);
    const db = postgres(env);
    return await work({ env, sql, db });
  } finally {
    tool("dropdb", ["-w", "--maintenance-db=postgres", name], env);
  }
}

function synthetic(inventory) {
  const { spaces, wakes, charges, protected: protectedCount } = inventory;
  assert(
    spaces?.length === 2 && wakes?.length === 2 && charges === 2 && [5, 6].includes(protectedCount),
  );
  assert(spaces.every((row) => row.node === "omm-drill" && row.host_registered));
  assert(["a", "b"].every((c) => spaces.some((row) => row.owner === c.repeat(64))));
}

async function build(archive, key, directory) {
  assert(PGHOST === "127.0.0.1");
  assert(!existsSync(archive));
  if (process.env.OMM_DRILL_PRESET === "1") {
    assert(archive === "/work/archive" && key === "/tmp/drill.key");
    createDrillKey(key, load("/run/secrets/omm_drill_key"));
  } else createDrillKey(key);
  try {
    return await temporary("build", async ({ env, sql, db }) => {
      const url = new URL("postgresql://127.0.0.1:" + PGPORT + "/" + env.PGDATABASE);
      url.username = PGUSER;
      if (PGPASSWORD) url.password = PGPASSWORD;
      tool(process.execPath, [join(root, "apps/api/dist/db/migrate.js")], {
        ...env,
        DATABASE_URL: url.href,
      });
      const { populate } = await import("./rehearse-sample.mjs");
      await populate(directory, sql);
      const exportSet = () =>
        run(
          "backup",
          archive,
          directory,
          key,
          {
            snapshot: (save) =>
              db.snapshot((inventory, dump) => {
                synthetic(inventory);
                assert.equal(inventory.protected, 6);
                return save(inventory, dump);
              }),
          },
          { drill: true },
        );
      sql("UPDATE omm_wakes SET writer=gen_random_uuid(), lease_until=now()+interval '20 seconds'");
      await assert.rejects(exportSet());
      sql("UPDATE omm_wakes SET writer=NULL, lease_until=NULL");
      const result = await exportSet();
      assert(result.attachments === 2 && result.wakes === 2 && result.spaces === 2);
      return result;
    });
  } catch (error) {
    if (!existsSync(archive)) rmSync(key, { force: true });
    throw error;
  }
}

// This fixture uses Pi Durable 1.12 full checkpoints for both reports.
// Read only their stored facts. Never register a task or resume a harness.
function verifyReports(directory, row) {
  const db = new DatabaseSync(join(directory, "space-" + row.id + ".sqlite"), { readOnly: true });
  try {
    const query =
      db.prepare(`SELECT r.content FROM documents d JOIN document_revisions r ON r.document_id=d.id
      WHERE d.kind='omm.private-report' AND d.key_value=? AND d.retired_at IS NULL
      AND r.kind='base' AND r.version=1 ORDER BY r.seq DESC LIMIT 1`);
    const delivered = JSON.parse(query.get("same").content);
    const pending = JSON.parse(query.get("pending").content);
    assert(
      delivered.status === "delivered" &&
        delivered.deliveredAt === 300 &&
        delivered.body === "private-" + row.owner[0],
    );
    assert(pending.status === "ready" && pending.deliveredAt === null && pending.dueAt === 400);
  } finally {
    db.close();
  }
  assert(readFileSync(join(directory, "attachments", row.id, "v1.txt"), "utf8") === row.owner[0]);
}

async function verify(archive, key, directory, sameHost) {
  return temporary("verify", async ({ sql, db }) => {
    const restore = (path) =>
      run(
        "restore",
        archive,
        path,
        key,
        {
          restore: (dump, inventory) => {
            synthetic(inventory);
            db.restore(dump, inventory);
            if (inventory.protected === 6)
              assert.equal(sql("SELECT count(*) FROM omm_model_settings"), "0");
          },
        },
        { drill: true },
      );
    const result = await restore(directory);
    assert(result.spaces === 2 && result.attachments === 2 && result.wakes === 2);
    assert.equal(
      sql(`SELECT (SELECT count(*) FROM omm_terminals),
      (SELECT count(*) FROM omm_browsers),(SELECT count(*) FROM omm_wakes),
      (SELECT count(*) FROM omm_spaces WHERE host_registered),(SELECT count(*) FROM omm_charges)`),
      "0|0|0|0|2",
    );
    const rows = JSON.parse(sql("SELECT json_agg(s ORDER BY owner) FROM omm_spaces s"));
    assert(rows.length === 2);
    for (const row of rows) verifyReports(directory, row);
    if (sameHost) await (await import("./rehearse-sample.mjs")).checkRuntime(directory, rows);
    await assert.rejects(restore(directory + "-blocked"), /psql failed/);
    assert.equal(sql("SELECT count(*) FROM omm_spaces"), "2");
    return result;
  });
}

async function main(args) {
  const local = args.length === 0;
  const [phase, externalArchive, externalKey] = args;
  assert(local || (args.length === 3 && ["build", "verify"].includes(phase)));
  assert(
    PGHOST === "127.0.0.1" ||
      (phase === "verify" && (PGHOST === "postgres" || PGHOST?.startsWith("/"))),
  );
  assert(/^\d+$/.test(PGPORT) && PGUSER);
  process.umask(0o077);
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "omm-check-")));
  const archive = local ? join(directory, "archive") : externalArchive;
  const key = local ? join(directory, "key") : externalKey;
  const original = join(directory, "original"),
    restored = join(directory, "restored");
  try {
    paths(archive, original, key);
    const first = local || phase === "build" ? await build(archive, key, original) : undefined;
    const second =
      local || phase === "verify" ? await verify(archive, key, restored, local) : undefined;
    if (local) assert.equal(first.generation, second.generation);
    console.log(
      JSON.stringify({ simulation: true, phase: phase ?? "roundtrip", ...(second ?? first) }),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
try {
  await main(process.argv.slice(2));
} catch (error) {
  // Never expose a client diagnostic containing raw SQL, paths, keys or payloads.
  const reason =
    /^(createdb|dropdb|psql|pg_restore|pg_dump)( failed)( during rehearsal| at line \d+ SQLSTATE [A-Z0-9]{5})?$/.test(
      error.message,
    )
      ? error.message
      : "Check synthetic archive, drill key and isolated PG settings";
  console.error(JSON.stringify({ simulation: true, failed: true, reason }));
  process.exitCode = 1;
}
