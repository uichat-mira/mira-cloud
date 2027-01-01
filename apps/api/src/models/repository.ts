import { and, eq, gt, sql } from "drizzle-orm";
import { browsers, modelSettings, spaces } from "../db/schema.js";
import { Changed, Expired } from "../identity/platform.js";
import type { Store } from "../identity/store.js";
import { initial, stored, updateSettings, type Settings, type Submission } from "./contract.js";

const label = (owner: string, revision: number) => "model-settings/" + owner + "/" + revision;
export function settingsRepository(
  db: Store,
  endpoints: readonly string[],
  hostLimit: number,
  now: () => number,
) {
  async function ready() {
    const r = await db.scoped({}, (tx) =>
      tx.execute(sql`SELECT 1 FROM pg_class c JOIN pg_roles r ON r.rolname=current_user
       WHERE c.oid='omm_model_settings'::regclass AND c.relrowsecurity AND c.relforcerowsecurity
       AND NOT r.rolsuper AND NOT r.rolbypassrls AND NOT pg_has_role(current_user,c.relowner,'MEMBER')
       AND has_table_privilege(current_user,c.oid,'SELECT')
       AND has_table_privilege(current_user,c.oid,'INSERT')
       AND has_table_privilege(current_user,c.oid,'UPDATE')`),
    );
    if (!r.rows.length) throw new Error("Model setting isolation unavailable");
  }

  function read(owner: string, row?: typeof modelSettings.$inferSelect): Settings {
    if (!row) return initial(hostLimit);
    const value = stored.parse(db.open(label(owner, row.revision), row.sealed));
    return { ...value, tokenLimit: Math.min(value.tokenLimit, hostLimit), revision: row.revision };
  }

  async function load(owner: string, expected?: number) {
    const [row] = await db.scoped({ owner }, (tx) =>
      tx.select().from(modelSettings).where(eq(modelSettings.owner, owner)),
    );
    if (expected !== undefined && expected !== (row?.revision ?? 0)) throw new Changed();
    return read(owner, row);
  }

  async function save(actor: { owner: string; slot: string; binding: string }, input: Submission) {
    const { owner, slot, binding } = actor;
    return db.scoped({ owner, slot }, async (tx) => {
      // The browser lock orders logout against configuration writes. No network I/O here.
      const [session] = await tx
        .select({ slot: browsers.slot })
        .from(browsers)
        .where(
          and(
            eq(browsers.slot, slot),
            eq(browsers.binding, binding),
            gt(browsers.until, new Date(now())),
          ),
        )
        .for("update");
      if (!session) throw new Expired();
      const [space] = await tx
        .select({ id: spaces.id })
        .from(spaces)
        .where(eq(spaces.owner, owner))
        .for("update");
      if (!space) throw new Expired();
      const [row] = await tx.select().from(modelSettings).where(eq(modelSettings.owner, owner));
      if ((row?.revision ?? 0) !== input.revision) throw new Changed();
      const next = updateSettings(read(owner, row), input, endpoints, hostLimit);
      const { revision, ...document } = next;
      const sealed = db.seal(label(owner, revision), document);
      await tx.insert(modelSettings).values({ owner, revision, sealed }).onConflictDoUpdate({
        target: modelSettings.owner,
        set: { revision, sealed },
      });
      return next;
    });
  }
  return { load, save, ready };
}
