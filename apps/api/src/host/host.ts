import { collect, exact } from "../sources/mcp.js";
import type { McpFetch } from "@earendil-works/pi-mcp";
import type { Command } from "./commands.js";
import { eq, and } from "drizzle-orm";
import {
  Conflict,
  openWriter,
  editSpace,
  conversation,
  type ConversationEdit,
  overview,
  type Edit,
  viewReport,
  type Permit,
  type Source,
  type Synthesize,
} from "@mira-cloud/omm-runtime";
import { terminals } from "../db/schema.js";
import { hosting } from "../identity/hosting.js";
import {
  Changed,
  digest,
  Expired,
  Reconnect,
  requireAdmission,
  type Configuration,
  type Platform,
} from "../identity/platform.js";
import type { Store } from "../identity/store.js";
import { Busy, Lost, wakeIndex, type Target } from "./queue.js";
import { usage } from "./usage.js";

export type Stage = "claim" | "open" | "commit" | "settled" | "closing" | "closed" | "indexed";
export type HostOptions = {
  observe?: (stage: Stage, target: Target) => void | Promise<void>;
  now?: () => number;
  intervalMs?: number;
  serviceFetch?: McpFetch;
  monthlyTokens?: number;
  synthesize?: (owner: string) => Synthesize;
  bindBrief?: (owner: string, revision?: number) => Promise<string>;
};
type Writer = Awaited<ReturnType<typeof openWriter>>;
type Result = { occurrence: string };
const maxBatch = 128;

// Transfer a slot directly to a waiting visitor. This bounds open databases
// independently of the number of requests waiting on Cloud Auth.
function slots(available: number) {
  const waiting: Array<() => void> = [];
  return async () => {
    if (available > 0) available--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    return () => {
      const next = waiting.shift();
      if (next) next();
      else available++;
    };
  };
}
function fault(error: unknown) {
  if (error instanceof Expired || error instanceof Reconnect) return "authorization";
  if (error instanceof Lost) return "lease";
  return "unavailable";
}

export function spaceHost(
  db: Store,
  api: Platform,
  config: Configuration,
  options: HostOptions = {},
) {
  const now = options.now ?? Date.now;
  const queue = wakeIndex(db, config.disk.node, now, config.admission);
  const auth = hosting(db, api, now);
  const costs = usage(db, now);
  const lanes = new Map<string, Promise<void>>();
  const inflight = new Map<string, Promise<Result>>();
  let active = 0,
    foreground = 0,
    backlog = 0,
    closing = false;
  let loopRun: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined, scan: Promise<number> | undefined;
  const interactiveSlot = slots(1),
    writerSlot = slots(2);
  const stats = () => ({ active, backlog, lanes: lanes.size, pending: inflight.size, foreground });
  // Serialize cold reads and writes for a space. Two independent background
  // lanes are reserved by sweep, one extra slot serves interactive work.
  async function serialize<T>(
    owner: string,
    interactive: boolean,
    run: () => Promise<T>,
  ): Promise<T> {
    requireAdmission(config, owner);
    if (closing || backlog >= 512) throw new Busy();
    backlog++;
    const before = lanes.get(owner);
    let done!: () => void;
    const barrier = new Promise<void>((resolve) => {
      done = resolve;
    });
    lanes.set(owner, barrier);
    await before;
    const release = interactive ? await interactiveSlot() : undefined;
    if (interactive) {
      foreground++;
    }
    try {
      return await run();
    } finally {
      if (interactive) {
        foreground--;
        release?.();
      }
      backlog--;
      if (lanes.get(owner) === barrier) lanes.delete(owner);
      done();
    }
  }
  async function current(owner: string) {
    requireAdmission(config, owner);
    const [row] = await db.scoped({ owner }, (tx) =>
      tx
        .select({ id: terminals.id })
        .from(terminals)
        .where(and(eq(terminals.owner, owner), eq(terminals.purpose, "offline"))),
    );
    if (!row) throw new Reconnect();
    return { owner, id: row.id };
  }
  async function resolve(
    grant: { owner: string; id: string },
    source: Pick<Source, "serviceId" | "appId"> | undefined,
    expected?: string,
  ): Promise<Source | null> {
    const t = await auth.access(grant);
    if (!source) return null;
    const list = await api.list(t);
    const found = expected
      ? exact(grant.owner, list, source, expected)
      : list.find((s) => s.appId === source.appId && s.serviceId === source.serviceId);
    if (
      !found ||
      found.status !== "available" ||
      (found.validUntil && Date.parse(found.validUntil) <= now())
    )
      throw new Changed();
    const { appId, serviceId, resource, revision, compatibilityRevision } = found;
    return {
      appId,
      serviceId,
      resource,
      revision,
      compatibilityRevision,
      ...(expected ? { endpoint: found.protocol.endpoint } : {}),
    };
  }
  async function visit(
    target: Target,
    request?: { cmd: Command; grantId: string; valid: () => Promise<void> },
  ) {
    const { owner, spaceId } = target;
    const lease = await queue.claim(target, !!request);
    let indexed = false,
      writer: Writer | undefined,
      lost = false;
    let release: (() => void) | undefined;
    const heartbeat = setInterval(() => {
      void queue.renew(lease).catch(() => {
        lost = true;
      });
    }, 5000);
    const check = async () => {
      if (lost) throw new Lost();
      await queue.renew(lease);
    };
    const observe = (stage: Stage) => options.observe?.(stage, target);
    try {
      await observe("claim");
      const space = await queue.locate(owner);
      if (space.id !== spaceId) throw new Lost();
      const grant = await current(owner);
      if (request && grant.id !== request.grantId) throw new Reconnect();
      const cmd = request?.cmd;
      const source = await resolve(grant, cmd?.action === "schedule" ? cmd.source : undefined);
      if (!request) {
        const checkedAt = Date.now();
        release = await writerSlot();
        if ((await current(owner)).id !== grant.id) throw new Reconnect();
        if (Date.now() - checkedAt > 1000) await auth.access(grant);
      }
      await check();
      const permit: Permit = async (plan) => {
        if (plan.grantId !== grant.id) return "revoked";
        try {
          const actual = await resolve(grant, plan.source ?? undefined, plan.selection?.stamp);
          if (
            actual?.resource !== plan.source?.resource ||
            actual?.revision !== plan.source?.revision ||
            actual?.compatibilityRevision !== plan.source?.compatibilityRevision
          )
            return "revoked";
          await costs.record({
            owner,
            occurrence: plan.occurrence,
            operation: "private/" + lease.writer,
          });
          await check();
          return "allow";
        } catch (e) {
          if (e instanceof Changed || e instanceof Expired || e instanceof Reconnect)
            return "revoked";
          console.warn(JSON.stringify({ event: "space_stage_deferred", reason: fault(e) }));
          return "retry";
        }
      };
      await observe("open");
      const send = options.serviceFetch;
      writer = await openWriter(
        config.disk,
        space,
        permit,
        now,
        send
          ? {
              synthesize: options.synthesize?.(owner),
              bind: async (choice) => {
                const resolved = await resolve(grant, choice, choice.stamp);
                if (!resolved) throw new Changed();
                await request?.valid();
                await check();
                return resolved;
              },
              collect: async (plan) => {
                const { source, selection } = plan;
                if (!selection || !source?.endpoint || grant.id !== plan.grantId) return "revoked";
                try {
                  const result = await collect(
                    selection,
                    source.endpoint,
                    (run) =>
                      auth.use(
                        grant,
                        (catalog) => exact(owner, catalog, selection, selection.stamp),
                        async (url, bearer) => {
                          await check();
                          return run(url, bearer);
                        },
                      ),
                    send,
                  );
                  await costs.record({
                    owner,
                    occurrence: plan.occurrence,
                    operation: "read/" + selection.tool + "/" + lease.writer,
                  });
                  return result;
                } catch (e) {
                  if (e instanceof Changed || e instanceof Expired || e instanceof Reconnect)
                    return "revoked";
                  if (e instanceof Lost) throw e;
                  return "failed";
                }
              },
            }
          : undefined,
      );
      active++;
      let conflict = false,
        next: number | null;
      try {
        if (cmd && request) {
          await request.valid();
          await check();
          try {
            if (cmd.action === "confirm") {
              const bind = options.bindBrief;
              await writer.confirm(
                cmd.occurrence,
                cmd.version,
                grant.id,
                digest(JSON.stringify([grant.id, cmd.occurrence, cmd.version])),
                cmd.reviewed,
                bind ? () => bind(owner, cmd.modelRevision) : undefined,
              );
            } else if (cmd.action === "schedule") {
              const plan = {
                occurrence: cmd.occurrence,
                dueAt: cmd.dueAt,
                grantId: grant.id,
                source,
                content: cmd.content,
              };
              await writer.submit(plan, digest(JSON.stringify(plan)));
            } else await writer.control(cmd.occurrence, cmd.action);
            await observe("commit");
          } catch (e) {
            if (e instanceof Conflict || e instanceof Changed) conflict = true;
            else throw e;
          }
        }
        next = await writer.drain();
        await observe("settled");
      } finally {
        try {
          const closingWriter = writer.close();
          try {
            await observe("closing");
          } finally {
            await closingWriter;
          }
        } finally {
          active--;
        }
      }
      await observe("closed");
      if (lost) throw new Lost();
      await queue.finish(lease, next);
      indexed = true;
      await observe("indexed");
      if (conflict) throw new Changed();
    } catch (error) {
      if (!indexed && !lost) {
        await queue.finish(lease, null, fault(error));
      }
      throw error;
    } finally {
      release?.();
      clearInterval(heartbeat);
    }
  }
  async function dispatch(owner: string, cmd: Command, valid: () => Promise<void>) {
    if (closing || inflight.size >= 512) throw new Busy();
    const grant = await current(owner);
    const key = digest(JSON.stringify([owner, grant.id, cmd]));
    const prior = inflight.get(key);
    if (prior) return prior;
    const running = (async () => {
      const { id } = await queue.locate(owner);
      const target = { owner, spaceId: id };
      await queue.signal(target);
      await serialize(owner, true, () => visit(target, { cmd, grantId: grant.id, valid }));
      return { occurrence: cmd.occurrence };
    })();
    inflight.set(key, running);
    try {
      return await running;
    } finally {
      inflight.delete(key);
    }
  }
  async function desk(owner: string) {
    return serialize(owner, true, async () => overview(config.disk, await queue.locate(owner)));
  }
  async function edit(owner: string, change: Edit, valid: () => Promise<void>) {
    return serialize(owner, true, async () => {
      const space = await queue.locate(owner);
      await valid();
      try {
        return await editSpace(config.disk, space, change, now);
      } catch (error) {
        if (error instanceof Conflict) throw new Changed();
        throw error;
      }
    });
  }
  async function chat(owner: string, valid: () => Promise<void>, change?: ConversationEdit) {
    return serialize(owner, true, async () => {
      const space = await queue.locate(owner);
      await valid();
      try {
        return await conversation(config.disk, space, change);
      } catch (error) {
        if (error instanceof Conflict) throw new Changed();
        throw error;
      }
    });
  }
  async function read(owner: string, key: string) {
    return serialize(owner, true, async () =>
      viewReport(config.disk, await queue.locate(owner), key),
    );
  }
  async function sweep() {
    const todo = await queue.due(maxBatch);
    async function lane() {
      for (let next = todo.shift(); next && !closing; next = todo.shift()) {
        const target = next;
        if (lanes.has(target.owner)) continue;
        try {
          await serialize(target.owner, false, () => visit(target));
        } catch (e) {
          if (!(e instanceof Busy))
            console.warn(JSON.stringify({ event: "space_deferred", reason: fault(e) }));
        }
      }
    }
    const count = todo.length;
    // At most four pending preflights, two simultaneous background writers.
    await Promise.all(Array.from({ length: 4 }, () => lane()));
    return count;
  }
  function scanOnce() {
    if (closing) throw new Busy();
    return (scan ??= sweep().finally(() => {
      scan = undefined;
    }));
  }
  let nextInventory = 0;
  async function loop() {
    if (closing) return;
    let delay = options.intervalMs ?? 500;
    try {
      if (now() >= nextInventory) {
        const added = await queue.rebuild();
        if (added < 100) nextInventory = now() + 60000;
      }
      if ((await scanOnce()) === maxBatch) delay = 5;
    } catch {
      delay = 5000;
      console.warn(JSON.stringify({ event: "wake_index_unavailable" }));
    }
    if (!closing)
      timer = setTimeout(() => {
        loopRun = loop();
      }, delay);
  }
  let started = false;
  async function start() {
    if (closing || started) throw new Busy();
    started = true;
    await queue.ready();
    loopRun = loop();
  }
  async function close() {
    closing = true;
    clearTimeout(timer);
    await Promise.allSettled([...inflight.values(), ...lanes.values(), scan, loopRun]);
  }
  return {
    dispatch,
    desk,
    edit,
    chat,
    read,
    start,
    close,
    scanOnce,
    stats,
    rebuild: queue.rebuild,
  };
}
export type SpaceHost = ReturnType<typeof spaceHost>;
