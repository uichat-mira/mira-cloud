import { setTimeout as delay } from "node:timers/promises";
import { and, eq, sql } from "drizzle-orm";
import { terminals } from "../db/schema.js";
import {
  Changed,
  DeploymentRejected,
  Expired,
  ownerOf,
  Reconnect,
  tokens,
  Unavailable,
  type Platform,
  type Tokens,
  type Service,
} from "./platform.js";
import type { Store } from "./store.js";

type Row = typeof terminals.$inferSelect;
export type Grant = { owner: string; id: string };
const label = (r: Grant, version: number) => JSON.stringify(["offline", r.owner, r.id, version]);
const owned = (owner: string) => and(eq(terminals.owner, owner), eq(terminals.purpose, "offline"));
const same = (r: Row) =>
  and(
    owned(r.owner),
    eq(terminals.id, r.id),
    eq(terminals.version, r.version),
    eq(terminals.phase, r.phase),
  );

export function hosting(db: Store, api: Platform, now = Date.now) {
  function unpack(row: Row) {
    const t = tokens.parse(db.open(label(row, row.version), row.sealed));
    if (t.purpose !== "offline" || ownerOf(t) !== row.owner || t.terminalId !== row.id)
      throw new Expired();
    return t;
  }
  function pack(t: Tokens) {
    if (t.purpose !== "offline") throw new Expired();
    const grant = { owner: ownerOf(t), id: t.terminalId };
    return { ...grant, purpose: t.purpose, sealed: db.seal(label(grant, 1), t) };
  }
  const lookup = (owner: string) =>
    db.scoped({ owner }, async (tx) => (await tx.select().from(terminals).where(owned(owner)))[0]);
  const expiredClaim = (row: Row) =>
    row.phase === "refreshing" && now() - row.changed.getTime() > 15000;
  const uncertain = (row: Row) =>
    db.scoped({ owner: row.owner }, (tx) =>
      tx.update(terminals).set({ phase: "uncertain" }).where(same(row)),
    );

  async function rotate(r: Row) {
    const old = unpack(r);
    if (
      Date.parse(old.refreshExpiresAt) <= now() ||
      Date.parse(old.refreshAbsoluteExpiresAt) <= now()
    )
      throw new Reconnect();
    // This commit MUST precede HTTP. A dead claimant can never be replaced using the same token.
    const [claim] = await db.scoped({ owner: r.owner }, (tx) =>
      tx
        .update(terminals)
        .set({ phase: "refreshing", changed: new Date(now()) })
        .where(same(r))
        .returning(),
    );
    if (!claim) return;
    try {
      const t = await api.rotate(old.refresh_token);
      if (
        t.purpose !== "offline" ||
        t.terminalId !== r.id ||
        ownerOf(t) !== r.owner ||
        t.refresh_token === old.refresh_token ||
        t.refreshAbsoluteExpiresAt !== old.refreshAbsoluteExpiresAt
      )
        throw new Expired();
      const changed = await db.scoped({ owner: r.owner }, (tx) =>
        tx
          .update(terminals)
          .set({
            sealed: db.seal(label(r, r.version + 1), t),
            version: sql`${terminals.version}+1`,
            phase: "active",
            changed: new Date(now()),
          })
          .where(same(claim))
          .returning({ id: terminals.id }),
      );
      if (!changed.length) {
        await api.revoke(t);
        throw new Expired();
      }
    } catch (error) {
      // The platform rejects an unrecognized deployment before reading the grant.
      // No transport exception or generic HTTP status establishes non-consumption.
      if (error instanceof DeploymentRejected) {
        await db.scoped({ owner: r.owner }, (tx) =>
          tx
            .update(terminals)
            .set({ phase: "active", changed: new Date(now()) })
            .where(same(claim)),
        );
        throw error;
      }
      await uncertain(claim);
      throw new Reconnect();
    }
  }
  async function access(grant: Grant) {
    for (let i = 0; i < 120; i++) {
      const r = await lookup(grant.owner);
      if (!r || r.id !== grant.id) throw new Expired();
      if (r.phase === "uncertain") throw new Reconnect();
      if (expiredClaim(r)) {
        await uncertain(r);
        throw new Reconnect();
      }
      if (r.phase === "refreshing") {
        await delay(70);
        continue;
      }
      const t = unpack(r);
      if (Date.parse(t.expiresAt) <= now() + 30000) {
        await rotate(r);
        continue;
      }
      try {
        await api.verify(t);
      } catch (error) {
        if (error instanceof Expired) {
          await uncertain(r);
          throw new Reconnect();
        }
        throw error;
      }
      const current = await lookup(grant.owner);
      if (current?.id !== grant.id || current.version !== r.version || current.phase !== "active")
        throw new Expired();
      return t;
    }
    throw new Unavailable();
  }
  async function status(owner: string) {
    const row = await lookup(owner);
    if (!row) return "none";
    if (row.phase === "uncertain" || expiredClaim(row)) return "reconnect";
    if (row.phase === "refreshing") return "refreshing";
    const t = unpack(row);
    if (Date.parse(t.refreshExpiresAt) <= now()) return "reconnect";
    // Viewing the account never rotates a refresh token or issues a service ticket.
    if (Date.parse(t.expiresAt) <= now() + 30000) return "pending";
    try {
      await api.verify(t);
      return "active";
    } catch (e) {
      if (!(e instanceof Expired)) throw e;
      await uncertain(row);
      return "reconnect";
    }
  }

  // Future jobs persist the exact grant reference, never an access token. A later
  // login or a replacement grant cannot make an old job executable again.
  async function use<T>(
    grant: Grant,
    expected: Pick<
      Service,
      "appId" | "serviceId" | "resource" | "revision" | "compatibilityRevision"
    >,
    run: (endpoint: string, bearer: string) => Promise<T>,
  ) {
    const t = await access(grant);
    const s = (await api.list(t)).find(
      (s) =>
        s.appId === expected.appId &&
        s.serviceId === expected.serviceId &&
        s.resource === expected.resource &&
        s.revision === expected.revision &&
        s.compatibilityRevision === expected.compatibilityRevision,
    );
    if (!s) throw new Changed();
    const ticket = await api.credential(t, s);
    const current = await lookup(grant.owner);
    if (
      current?.id !== grant.id ||
      current.phase !== "active" ||
      unpack(current).access_token !== t.access_token
    )
      throw new Expired();
    return run(s.protocol.endpoint, ticket.token);
  }
  return { access, status, pack, unpack, use };
}
