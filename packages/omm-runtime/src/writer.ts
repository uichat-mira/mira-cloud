import type { Collect, Selection } from "./collection.ts";
import { setImmediate as tick } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineExtension, Harness } from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import { NodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { agreements, briefingTask, type Permit, type Source } from "./briefing.ts";
import { readReport } from "./delivery.ts";
import type { Space, Volume } from "./view.ts";
import { exclusive } from "./view.ts";
import { confirmPlan } from "./work.ts";

export async function openWriter(
  v: Volume,
  s: Space,
  permit: Permit,
  now: () => number = Date.now,
  readers?: { bind: (choice: Selection) => Promise<Source>; collect: Collect },
) {
  const raw = await exclusive(v, s);
  const db = new NodeSqliteDatabase(raw);
  const task = briefingTask(permit, readers?.collect);
  let harness: Harness | undefined;
  let failed = false;
  let change = 0;
  let notify: (() => void) | undefined;
  try {
    const registry = createRegistry();
    registry.install(defineExtension({ name: "omm", tasks: [task] }));
    const h = await Harness.open(
      await SqliteStorage.open(db),
      {
        registry,
        models: createModels(),
        now,
        onWake: () => {
          change++;
          notify?.();
        },
        onReport: () => {
          failed = true;
          notify?.();
        },
      },
      context,
    );
    harness = h;
    const commands = await agreements(h, task, now);
    return {
      ...commands,
      async confirm(
        id: string,
        version: number,
        grantId: string,
        fingerprint: string,
        reviewed = false,
      ) {
        const plan = await confirmPlan(raw, h, id, version, grantId, now, reviewed, readers?.bind);
        return commands.submit(plan, fingerprint);
      },
      read: (key: string) => readReport(h, key),
      async drain() {
        const deadline = Date.now() + 30000;
        for (;;) {
          if (failed || Date.now() >= deadline) throw new Error("Space did not settle");
          const before = change;
          h.resume();
          await tick();
          if (h.wake().active) {
            // Wake transitions are hints. Also check progress if Pi coalesces notifications.
            await new Promise<void>((resolve) => {
              const timeout = setTimeout(resolve, 100);
              notify = () => {
                clearTimeout(timeout);
                resolve();
              };
            });
            notify = undefined;
            continue;
          }
          const state = await h.inspect(context);
          if (state.tasks.some((t) => t.state.kind === "blocked")) throw new Error("Blocked task");
          const wake = h.wake();
          if (!wake.active && before === change && !failed) return wake.at ?? null;
        }
      },
      close: () => h.close(context),
    };
  } catch (e) {
    if (harness) await harness.close(context);
    else await db.close();
    throw e;
  }
}
