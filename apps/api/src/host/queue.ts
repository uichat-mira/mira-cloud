import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { spaces, wakes } from "../db/schema.js";
import type { Store } from "../identity/store.js";
export class Busy extends Error {}
export class Lost extends Error {}
export type Lease = typeof wakes.$inferSelect;
export type Target = { owner: string; spaceId: string };
const targets = z.array(z.object({ owner: z.string().regex(/^[0-9a-f]{64}$/), spaceId: z.uuid() }));
const free = sql`(${wakes.writer} is null or ${wakes.until} <= clock_timestamp())`;
const lifetime = sql`clock_timestamp()+ interval '20 seconds'`;

export function wakeIndex(
  db: Store,
  node: string,
  now: () => number,
  admission?: ReadonlySet<string>,
) {
  // Filter before LIMIT, so a removed account cannot starve eligible owners.
  const admitted = admission ? sql`and i.owner = any(${sql.param([...admission])}::text[])` : sql``;
  const scope = { node };
  const byId = (id: string) => and(eq(wakes.spaceId, id), eq(wakes.node, node));
  const owned = (r: Lease) =>
    and(
      byId(r.spaceId),
      eq(wakes.epoch, r.epoch),
      eq(wakes.writer, r.writer!),
      sql`${wakes.until}>clock_timestamp()`,
    );
  const ready = () =>
    db.scoped(scope, async (tx) => {
      await tx.execute(sql`select id from omm_host_inventory limit 0`);
      const result =
        await tx.execute(sql`select count(*)::int as n from pg_class where oid in ('omm_wakes'::regclass,'omm_charges'::regclass)
     and relrowsecurity and relforcerowsecurity and not pg_has_role(current_user,relowner,'MEMBER')
     and has_table_privilege(current_user,oid,'SELECT') and has_table_privilege(current_user,oid,'INSERT')
     and has_table_privilege(current_user,oid,'UPDATE')`);
      if (result.rows[0]?.["n"] !== 2) throw new Error("Host role unavailable");
    });
  async function rebuild(limit = 100) {
    return db.scoped(scope, async (tx) => {
      const rows = await tx.execute(sql`insert into omm_wakes(space_id,node)
       select i.id,i.node from omm_host_inventory i left join omm_wakes w on i.id=w.space_id
       where i.node=${node} ${admitted} and w.space_id is null order by i.id limit ${limit}
       on conflict do nothing returning space_id`);
      return rows.rows.length;
    });
  }
  async function due(limit: number) {
    return db.scoped(scope, async (tx) => {
      const at = new Date(now());
      const result = await tx.execute(sql`select i.owner,w.space_id as "spaceId"
        from omm_wakes w join omm_host_inventory i on w.space_id=i.id and w.node=i.node
        where w.node=${node} ${admitted} and (w.writer is null or w.lease_until<=clock_timestamp())
          and (w.dirty or w.next_wake_at <= ${at})
          and (w.retry_at is null or w.retry_at <= ${at})
        order by coalesce(w.retry_at,w.next_wake_at,'-infinity'::timestamptz),w.space_id limit ${limit}`);
      return targets.parse(result.rows);
    });
  }
  async function locate(owner: string) {
    const [space] = await db.scoped({ owner }, (tx) =>
      tx
        .select()
        .from(spaces)
        .where(and(eq(spaces.owner, owner), eq(spaces.node, node), eq(spaces.active, true))),
    );
    if (!space) throw new Lost();
    return space;
  }
  // Increment before joining a busy lane. The caller still owns the command body
  // until Pi acknowledges its commit. A sequence number is never an acceptance.
  async function signal(target: Target) {
    await db.scoped({ ...scope, owner: target.owner }, async (tx) => {
      const [space] = await tx
        .select({ id: spaces.id, registered: spaces.registered })
        .from(spaces)
        .where(
          and(
            eq(spaces.owner, target.owner),
            eq(spaces.id, target.spaceId),
            eq(spaces.node, node),
            eq(spaces.active, true),
          ),
        );
      if (!space) throw new Lost();
      // A login-only space has never accepted work. It must not be treated
      // as a missing projection during inventory recovery.
      if (!space.registered)
        await tx
          .update(spaces)
          .set({ registered: true })
          .where(and(eq(spaces.owner, target.owner), eq(spaces.id, space.id)));
      await tx
        .insert(wakes)
        .values({ spaceId: space.id, node, events: 1 })
        .onConflictDoUpdate({
          target: wakes.spaceId,
          set: { events: sql`${wakes.events}+1`, dirty: true, retry: null },
        });
    });
  }
  async function claim(target: Target, explicit: boolean) {
    const at = new Date(now());
    const [lease] = await db.scoped(scope, (tx) =>
      tx
        .update(wakes)
        .set({
          dirty: true,
          writer: randomUUID(),
          epoch: sql`${wakes.epoch}+1`,
          until: lifetime,
        })
        .where(
          and(
            byId(target.spaceId),
            free,
            explicit
              ? undefined
              : sql`(${wakes.dirty} or ${wakes.next}<=${at}) and (${wakes.retry} is null or ${wakes.retry}<=${at})`,
          ),
        )
        .returning(),
    );
    if (!lease) throw new Busy();
    return lease;
  }
  async function renew(lease: Lease) {
    const rows = await db.scoped(scope, (tx) =>
      tx
        .update(wakes)
        .set({ until: lifetime })
        .where(owned(lease))
        .returning({ id: wakes.spaceId }),
    );
    if (!rows.length) throw new Lost();
  }
  async function finish(lease: Lease, next: number | null, fault?: string) {
    const unchanged = eq(wakes.events, lease.events);
    const retry = new Date(now() + Math.min(300000, 2000 * 2 ** Math.min(lease.failures, 8)));
    // Release only our lease. A new arrival keeps dirty and the previous
    // deadline, even if the old close completed successfully.
    const [updated] = await db.scoped(scope, (tx) =>
      tx
        .update(wakes)
        .set({
          writer: null,
          until: null,
          next: fault
            ? wakes.next
            : sql`case when ${unchanged} then ${next === null ? null : new Date(next)}::timestamptz else ${wakes.next} end`,
          dirty: fault ? true : sql`not (${unchanged})`,
          fault: fault ?? null,
          failures: fault ? sql`${wakes.failures}+1` : 0,
          retry: fault
            ? sql`case when ${unchanged} then ${retry}::timestamptz else null end`
            : null,
        })
        .where(owned(lease))
        .returning({ dirty: wakes.dirty }),
    );
    if (!updated) throw new Lost();
    return updated;
  }
  return { ready, rebuild, due, locate, signal, claim, renew, finish };
}
