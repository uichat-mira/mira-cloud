import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";

import type { CoreDb } from "../db/client.js";
import { spaces } from "../db/schema.js";
import { type Configuration, Expired } from "./platform.js";

type Tx = Parameters<Parameters<CoreDb["transaction"]>[0]>[0];
export function store(db: CoreDb, config: Configuration) {
  const aad = (label: string) =>
    Buffer.from(
      JSON.stringify([
        "omm-v1",
        config.origin,
        config.auth,
        config.client,
        config.deployment,
        label,
      ]),
    );
  function seal(label: string, value: unknown) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", config.seal, iv);
    cipher.setAAD(aad(label));
    return Buffer.concat([
      iv,
      cipher.update(JSON.stringify(value)),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64url");
  }
  function open(label: string, value: string): unknown {
    const data = Buffer.from(value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", config.seal, data.subarray(0, 12));
    cipher.setAAD(aad(label));
    cipher.setAuthTag(data.subarray(-16));
    return JSON.parse(
      Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString("utf8"),
    ) as unknown;
  }
  function scoped<T>(
    scope: { owner?: string; slot?: string; node?: string },
    run: (tx: Tx) => Promise<T>,
  ) {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('omm.node', ${scope.node ?? ""}, true), set_config('omm.owner', ${scope.owner ?? ""}, true), set_config('omm.browser', ${scope.slot ?? ""}, true)`,
      );
      return run(tx);
    });
  }
  async function ready() {
    const { verifyVolume } = await import("@mira-cloud/omm-runtime");
    await verifyVolume(config.disk);
    const r =
      await db.execute(sql`select count(*)::int as n from pg_class c join pg_roles r on r.rolname=current_user
      where c.oid in ('omm_spaces'::regclass,'omm_terminals'::regclass,'omm_browsers'::regclass)
      and c.relrowsecurity and c.relforcerowsecurity and not r.rolsuper and not r.rolbypassrls
      and not pg_has_role(current_user,c.relowner,'MEMBER')
      and has_table_privilege(current_user,c.oid,'SELECT') and has_table_privilege(current_user,c.oid,'UPDATE')
      and has_table_privilege(current_user,c.oid,'INSERT')
      and (c.oid='omm_spaces'::regclass or has_table_privilege(current_user,c.oid,'DELETE'))`);
    if (r.rows[0]?.["n"] !== 3) throw new Error("Identity database isolation unavailable");
  }
  async function provision(owner: string) {
    const { ensureSpace } = await import("@mira-cloud/omm-runtime");
    const { node, volume } = config.disk;
    // Commit the intended mapping before touching disk. A pending row survives a crash.
    await scoped({ owner }, (tx) =>
      tx
        .insert(spaces)
        .values({ owner, node, volume })
        .onConflictDoNothing({ target: spaces.owner }),
    );
    await scoped({ owner }, async (tx) => {
      const [row] = await tx.select().from(spaces).where(eq(spaces.owner, owner)).for("update");
      if (!row) throw new Expired();
      await ensureSpace(config.disk, row);
      if (!row.active)
        await tx
          .update(spaces)
          .set({ active: true })
          .where(and(eq(spaces.id, row.id), eq(spaces.owner, owner)));
    });
  }
  return { open, seal, scoped, provision, ready };
}
export type Store = ReturnType<typeof store>;
