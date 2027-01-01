import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";

const psql = ["-X", "-qAt", "-w", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"];
const preflight = `
  SET LOCAL row_security=off;
  SET LOCAL timezone='UTC';
  SET LOCAL lock_timeout='5s';
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
       OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
         AND pid<>pg_backend_pid() AND backend_type='client backend')
    THEN RAISE EXCEPTION 'Offline maintenance connection required'; END IF;
  END $$;
`;

// These tables are under forced RLS. Never substitute a tenant-filtered inventory.
const catalog = `jsonb_build_object(
  'spaces', (SELECT jsonb_agg(s ORDER BY id) FROM public.omm_spaces s),
  'wakes', (SELECT coalesce(jsonb_agg(w ORDER BY space_id), '[]') FROM public.omm_wakes w),
  'protected', (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace
    AND relname IN ('omm_spaces','omm_wakes','omm_charges','omm_browsers','omm_terminals','omm_model_settings')
    AND relrowsecurity AND relforcerowsecurity),
  'charges', (SELECT count(*) FROM public.omm_charges),
  'migrations', (SELECT jsonb_agg(hash ORDER BY id) FROM drizzle.__drizzle_migrations)
)`;
const snapshot = `
  BEGIN;
  ${preflight}
  LOCK TABLE public.omm_spaces, public.omm_wakes, public.omm_charges, public.omm_terminals,
    public.omm_browsers, public.omm_model_settings, public.task_metadata,
    drizzle.__drizzle_migrations IN SHARE MODE NOWAIT;
  DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname IN ('public','drizzle')
       AND (schemaname||'.'||tablename) NOT IN ('public.omm_spaces','public.omm_wakes',
       'public.omm_charges','public.omm_terminals','public.omm_browsers','public.omm_model_settings','public.task_metadata',
       'drizzle.__drizzle_migrations'))
    THEN RAISE EXCEPTION 'Unexpected table'; END IF;
  END $$;
  SELECT ${catalog};
`;

// Execute all reconstructed DDL, COPY, verification and quarantine in one
// transaction. A conflict must not leave a runnable half-restored database.
const blank = `
  ${preflight}
  DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public'))
      OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace)
      OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace)
      OR EXISTS (SELECT 1 FROM pg_type WHERE typnamespace='public'::regnamespace)
    THEN RAISE EXCEPTION 'Empty destination required'; END IF;
  END $$;
`;
function quarantine(expected) {
  // A 06 archive has exactly five protected tables and no model settings table.
  // A 07 archive must contain the extra table with no credential-bearing rows.
  if (![5, 6].includes(expected.protected)) throw new Error("Invalid recovery inventory");
  const hasSettings =
    expected.protected === 5
      ? "to_regclass('public.omm_model_settings') IS NOT NULL"
      : "EXISTS (SELECT 1 FROM public.omm_model_settings)";
  const hex = Buffer.from(JSON.stringify(expected)).toString("hex");
  return `
    SET LOCAL timezone='UTC';
    SET LOCAL row_security=off;
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM public.omm_terminals) OR EXISTS (SELECT 1 FROM public.omm_browsers)
        OR ${hasSettings}
        OR ${catalog} IS DISTINCT FROM convert_from(decode('${hex}','hex'),'UTF8')::jsonb
      THEN RAISE EXCEPTION 'Invalid restored inventory'; END IF;
    END $$;
    DELETE FROM public.omm_wakes;
    UPDATE public.omm_spaces SET host_registered=false, hosting_epoch=gen_random_uuid();
  `;
}

export function postgres(env) {
  const { PGHOST, PGPORT, PGUSER, PGDATABASE } = env;
  if (
    !PGHOST ||
    !PGPORT ||
    !PGUSER ||
    !PGDATABASE ||
    !/^[a-zA-Z0-9_-]+$/.test(PGDATABASE) ||
    /^(postgres|template[01])$/i.test(PGDATABASE)
  )
    throw new Error("Dedicated database settings required");
  const options = {
    env: { ...env, PGCONNECT_TIMEOUT: "10", PGCLIENTENCODING: "UTF8" },
    timeout: 600000,
  };
  function run(command, args, input) {
    const result = spawnSync(command, args, { ...options, input, maxBuffer: 128 * 1024 * 1024 });
    if (result.status !== 0) {
      const diagnostic = result.stderr
        ?.toString()
        .match(/psql:<stdin>:(\d+): ERROR:\s+([A-Z0-9]{5}):/);
      if (diagnostic)
        throw new Error("psql failed at line " + diagnostic[1] + " SQLSTATE " + diagnostic[2]);
      throw new Error(command + " failed");
    }
    return result.stdout;
  }
  const render = (dump) =>
    run("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "-f", "-"], dump);
  return {
    // The lock holder remains separate from pg_dump. Only share-compatible
    // reads can proceed while the caller serializes private files.
    snapshot(save) {
      return new Promise((resolve, reject) => {
        const child = spawn("psql", psql, { ...options, stdio: ["pipe", "pipe", "ignore"] });
        let saved, failure;
        child.on("error", reject);
        child.stdin.on("error", reject);
        createInterface({ input: child.stdout }).on("line", (line) => {
          try {
            const inventory = JSON.parse(line);
            if (inventory.protected !== 6) throw new Error("Offline inventory unavailable");
            const dump = run("pg_dump", [
              "-w",
              "-Fc",
              "--no-privileges",
              "--schema=public",
              "--schema=drizzle",
              "--exclude-table-data=public.omm_terminals",
              "--exclude-table-data=public.omm_browsers",
              "--exclude-table-data=public.omm_model_settings",
            ]);
            // Reject an unreadable dump or SQL exceeding our restore buffer
            // before publishing the archive.
            render(dump);
            saved = save(inventory, dump);
          } catch (error) {
            failure = error;
          } finally {
            child.stdin.end("ROLLBACK;\n");
          }
        });
        child.on("close", (code) => {
          if (failure) reject(failure);
          else if (code !== 0 || !saved) reject(new Error("Offline inventory unavailable"));
          else resolve(saved);
        });
        child.stdin.write(snapshot + "\n");
      });
    },
    restore(dump, inventory) {
      const sql = render(dump);
      // --schema=public emits CREATE SCHEMA even on a pristine template0
      // target. Preserve its existing permissions, changing only the DDL
      // header before any COPY payload can appear.
      const create = Buffer.from("\nCREATE SCHEMA public;\n");
      const offset = sql.indexOf(create);
      if (offset >= 0 && offset < sql.indexOf("\nCREATE TABLE ")) sql.write("--", offset + 1);
      run(
        "psql",
        [...psql, "--single-transaction", "-f", "-"],
        Buffer.concat([Buffer.from(blank), sql, Buffer.from("\n" + quarantine(inventory))]),
      );
    },
  };
}
