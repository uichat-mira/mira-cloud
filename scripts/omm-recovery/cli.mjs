#!/usr/bin/env node
import { run } from "./archive.mjs";
import { postgres } from "./postgres.mjs";

const [, , action, archive, volume, key] = process.argv;
if (
  process.argv.length !== 6 ||
  !["backup", "restore"].includes(action) ||
  process.env.OMM_OFFLINE !== "1" ||
  process.env.OMM_IDENTITY === "on" ||
  !["off", undefined].includes(process.env.OMM_HOST)
) {
  console.error(
    "OMM_OFFLINE=1 node scripts/omm-recovery/cli.mjs backup|restore <archive> <volume> <key-file>",
  );
  process.exitCode = 2;
} else {
  process.umask(0o077);
  try {
    const result = await run(action, archive, volume, key, postgres(process.env));
    console.log(JSON.stringify(result));
  } catch (error) {
    // Never log postgres stderr, file paths, raw workspace data or secrets.
    const known = [
      "Offline inventory unavailable",
      "pg_dump failed",
      "pg_restore failed",
      "psql failed",
      "Dedicated database settings required",
    ];
    const reason =
      known.includes(error.message) ||
      /^psql failed at line \d+ SQLSTATE [A-Z0-9]{5}$/.test(error.message)
        ? error.message
        : "Check integrity, permissions and paths";
    console.error(JSON.stringify({ action, failed: true, reason }));
    process.exitCode = 1;
  }
}
