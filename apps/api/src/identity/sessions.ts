import type { ModelCenter } from "../models/center.js";
import { inspect, exact, stamp } from "../sources/mcp.js";
import type { McpFetch } from "@earendil-works/pi-mcp";
import type { Edit } from "@mira-cloud/omm-runtime";
import type { SpaceHost } from "../host/host.js";
import type { Command } from "../host/commands.js";
import { randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";

import { browsers, spaces, terminals } from "../db/schema.js";
import { hosting } from "./hosting.js";
import {
  Changed,
  digest,
  Expired,
  flow,
  ownerOf,
  requireAdmission,
  random,
  tokens,
  type Configuration,
  type Flow,
  type Platform,
  type Tokens,
} from "./platform.js";
import type { Store } from "./store.js";

export function sessions(
  db: Store,
  api: Platform,
  config: Configuration,
  now = Date.now,
  host?: SpaceHost,
  send?: McpFetch,
) {
  const hosted = hosting(db, api, now);
  const live = (slot: string) => and(eq(browsers.slot, slot), gt(browsers.until, new Date(now())));
  const pending = (purpose: Flow["purpose"]) => ({
    purpose,
    state: random(),
    verifier: random(),
    deadline: now() + 300000,
  });
  const get = (slot: string) =>
    db.scoped({ slot }, async (tx) => (await tx.select().from(browsers).where(live(slot)))[0]);
  function interactive(slot: string, binding: string) {
    const t = tokens.parse(db.open("session/" + slot, binding));
    if (t.purpose !== "interactive") throw new Expired();
    return t;
  }
  async function authenticate(slot: string, epoch?: string) {
    const r = await get(slot);
    if (!r?.binding || (epoch !== undefined && digest(r.binding) !== epoch)) throw new Expired();
    const t = interactive(slot, r.binding);
    const owner = ownerOf(t);
    requireAdmission(config, owner);
    await api.verify(t);
    return { t, owner, binding: r.binding };
  }
  async function check(slot: string, binding: string) {
    if ((await get(slot))?.binding !== binding) throw new Expired();
  }
  async function begin(previous: string) {
    if (previous) {
      const old = await get(previous);
      if (old?.binding) {
        try {
          await api.verify(interactive(previous, old.binding));
          throw new Changed();
        } catch (error) {
          if (!(error instanceof Expired)) throw error;
        }
      }
      await db.scoped({ slot: previous }, (tx) =>
        tx.delete(browsers).where(eq(browsers.slot, previous)),
      );
    }
    const cookie = random(),
      slot = digest(cookie),
      f = pending("interactive");
    await db.scoped({ slot }, (tx) =>
      tx
        .insert(browsers)
        .values({ slot, flow: db.seal("flow/" + slot, f), until: new Date(f.deadline) }),
    );
    return { cookie, url: api.authorize(f) };
  }
  async function offline(slot: string, epoch: string) {
    const a = await authenticate(slot, epoch);
    const [space] = await db.scoped({ owner: a.owner }, (tx) =>
      tx.select({ epoch: spaces.hostingEpoch }).from(spaces).where(eq(spaces.owner, a.owner)),
    );
    if (!space) throw new Expired();
    const f = { ...pending("offline"), hostingEpoch: space.epoch };
    const rows = await db.scoped({ slot }, (tx) =>
      tx
        .update(browsers)
        .set({ flow: db.seal("flow/" + slot, f), attempt: null })
        .where(and(live(slot), eq(browsers.binding, a.binding)))
        .returning({ slot: browsers.slot }),
    );
    if (!rows.length) throw new Expired();
    return api.authorize(f);
  }
  async function finish(slot: string, state: string, code: string) {
    const attempt = randomUUID();
    const { f, binding } = await db.scoped({ slot }, async (tx) => {
      const [row] = await tx.select().from(browsers).where(live(slot)).for("update");
      if (!row?.flow) throw new Expired();
      const f = flow.parse(db.open("flow/" + slot, row.flow));
      if (f.deadline <= now() || f.state !== state || (f.purpose === "offline") !== !!row.binding)
        throw new Expired();
      await tx.update(browsers).set({ flow: null, attempt }).where(live(slot));
      return { f, binding: row.binding };
    });
    if (!code) throw new Expired();
    const t = await api.exchange(code, f);
    const owner = ownerOf(t);
    let replaced: Tokens | undefined;
    try {
      requireAdmission(config, owner);
      if (binding) {
        const login = interactive(slot, binding);
        if (ownerOf(login) !== owner) throw new Expired();
        await api.verify(login);
      }
      await api.verify(t);
      if (!binding) await db.provision(owner);
      await db.scoped({ owner, slot }, async (tx) => {
        const data =
          t.purpose === "interactive"
            ? { binding: db.seal("session/" + slot, t), until: new Date(t.expiresAt) }
            : {};
        const result = await tx
          .update(browsers)
          .set({ ...data, attempt: null })
          .where(and(live(slot), eq(browsers.attempt, attempt)))
          .returning({ slot: browsers.slot });
        if (!result.length || now() >= f.deadline) throw new Expired();
        if (t.purpose === "offline") {
          // A stop or a newer confirmation on any device invalidates older callbacks.
          if (!f.hostingEpoch) throw new Expired();
          const updated = await tx
            .update(spaces)
            .set({ hostingEpoch: randomUUID() })
            .where(and(eq(spaces.owner, owner), eq(spaces.hostingEpoch, f.hostingEpoch)))
            .returning({ id: spaces.id });
          if (!updated.length) throw new Changed();
          const [old] = await tx
            .delete(terminals)
            .where(and(eq(terminals.owner, owner), eq(terminals.purpose, "offline")))
            .returning();
          if (old) replaced = hosted.unpack(old);
          await tx.insert(terminals).values(hosted.pack(t));
        }
      });
    } catch (error) {
      await api
        .revoke(t)
        .catch(() => console.error(JSON.stringify({ event: "unbound_terminal_revoke_failed" })));
      throw error;
    }
    if (replaced)
      await api
        .revoke(replaced)
        .catch(() => console.error(JSON.stringify({ event: "replaced_terminal_revoke_failed" })));
  }
  async function logout(slot: string, epoch: string) {
    const old = await db.scoped({ slot }, async (tx) => {
      const [r] = await tx.select().from(browsers).where(eq(browsers.slot, slot)).for("update");
      if (!r) return;
      if (r.binding && digest(r.binding) !== epoch) throw new Expired();
      await tx.delete(browsers).where(eq(browsers.slot, slot));
      return r.binding;
    });
    if (old) await api.revoke(interactive(slot, old));
  }
  async function stop(slot: string, epoch: string) {
    const { owner, binding } = await authenticate(slot, epoch);
    const [old] = await db.scoped({ owner, slot }, async (tx) => {
      const rows = await tx
        .update(browsers)
        .set({ flow: null, attempt: null })
        .where(and(live(slot), eq(browsers.binding, binding)))
        .returning();
      if (!rows.length) throw new Expired();
      await tx.update(spaces).set({ hostingEpoch: randomUUID() }).where(eq(spaces.owner, owner));
      return tx
        .delete(terminals)
        .where(and(eq(terminals.owner, owner), eq(terminals.purpose, "offline")))
        .returning();
    });
    if (old) await api.revoke(hosted.unpack(old));
  }
  async function account(slot: string, describe?: ModelCenter["describe"]) {
    const { t, owner, binding } = await authenticate(slot);
    const hosting = await hosted.status(owner);
    const models = await describe?.(owner);
    await check(slot, binding);
    return {
      ...(host ? (config.admission ? { privateHost: true } : { isolatedHost: true }) : {}),
      ...models,
      subject: t.subject,
      epoch: digest(binding),
      expiresAt: t.expiresAt,
      hosting,
    };
  }
  async function list(slot: string, epoch: string) {
    const { t, binding } = await authenticate(slot, epoch);
    const data = await api.list(t);
    await check(slot, binding);
    return data.map(({ appId, appName, serviceId, name, status, reason }) => ({
      appId,
      appName,
      serviceId,
      name,
      status,
      reason,
    }));
  }
  async function readers(
    slot: string,
    epoch: string,
    choice: { appId: string; serviceId: string },
  ) {
    if (!send || !host) throw new Changed();
    const { owner, binding, t } = await authenticate(slot, epoch);
    const service = exact(owner, await api.list(t), choice);
    const version = stamp(owner, service);
    const tools = await inspect(
      service.protocol.endpoint,
      async (run) => {
        await check(slot, binding);
        const s = exact(owner, await api.list(t), choice, version);
        const ticket = await api.credential(t, s);
        await check(slot, binding);
        return run(s.protocol.endpoint, ticket.token);
      },
      send,
    );
    await check(slot, binding);
    return { stamp: version, tools };
  }
  async function prepare(slot: string, epoch: string, sourceId: string | null) {
    if (!host) throw new Changed();
    const { owner, binding, t } = await authenticate(slot, epoch);
    let excerpt: string | undefined;
    if (sourceId) {
      const source = await host.read(owner, sourceId);
      if (!source?.accepted || source.status !== "delivered" || !source.body) throw new Changed();
      excerpt = Array.from(source.body).slice(0, 300).join("");
    }
    return {
      owner,
      slot,
      binding,
      excerpt,
      valid: async (completed = false) => {
        if (completed) await api.verify(t);
        await check(slot, binding);
      },
    };
  }
  async function desk(slot: string, epoch: string, change?: Edit) {
    if (!host) throw new Changed();
    const { owner, binding } = await authenticate(slot, epoch);
    const valid = () => check(slot, binding);
    const value = change
      ? await host.edit(owner, change, valid)
      : { items: await host.desk(owner) };
    await valid();
    return value;
  }
  async function submit(slot: string, epoch: string, cmd: Command) {
    if (!host) throw new Changed();
    const { owner, binding } = await authenticate(slot, epoch);
    const valid = () => check(slot, binding);
    const result = await host.dispatch(owner, cmd, valid);
    await valid();
    return result;
  }
  async function report(slot: string, epoch: string, key: string) {
    const { owner, binding } = await authenticate(slot, epoch);
    if (host) {
      const value = await host.read(owner, key);
      await check(slot, binding);
      return value;
    }
    const [space] = await db.scoped({ owner }, (tx) =>
      tx
        .select()
        .from(spaces)
        .where(and(eq(spaces.owner, owner), eq(spaces.active, true))),
    );
    if (!space) throw new Expired();
    const { viewReport } = await import("@mira-cloud/omm-runtime");
    const result = await viewReport(config.disk, space, key);
    await check(slot, binding);
    return result;
  }
  return {
    begin,
    offline,
    finish,
    logout,
    stop,
    account,
    list,
    readers,
    prepare,
    desk,
    report,
    submit,
  };
}
