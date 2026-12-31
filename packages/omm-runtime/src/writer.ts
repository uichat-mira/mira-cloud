import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { setImmediate as tick } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineExtension, Harness } from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import { NodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { agreements, briefingTask, type Permit } from "./briefing.ts";
import { readReport } from "./delivery.ts";
import type { Space, Volume } from "./view.ts";
import { ensureSpace } from "./view.ts";
import { join } from "node:path";

export async function openWriter(
  v: Volume,
  s: Space,
  permit: Permit,
  now: () => number = Date.now,
) {
  if (!s.active) throw new Error("Inactive space");
  await ensureSpace(v, s);
  // URI mode=rw forbids creation even if the file disappears after validation.
  const uri = pathToFileURL(join(v.directory, `space-${s.id}.sqlite`)).href + "?mode=rw";
  const raw = new DatabaseSync(uri, { timeout: 0 });
  const db = new NodeSqliteDatabase(raw);
  const task = briefingTask(permit);
  let harness: Harness | undefined;
  let failed = false;
  let change = 0;
  let notify: (() => void) | undefined;
  try {
    raw.exec("PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE; COMMIT;");
    if (
      !raw
        .prepare("SELECT 1 FROM omm_space_identity WHERE id=? AND marker=? AND node=? AND volume=?")
        .get(s.id, s.marker, s.node, s.volume)
    )
      throw new Error("Space mismatch");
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
