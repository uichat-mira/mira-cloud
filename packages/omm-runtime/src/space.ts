import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  createRegistry,
  defineExtension,
  Harness,
  type HarnessOptions,
} from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { deliverReport, privateReports } from "./delivery.ts";

type Host = Pick<HarnessOptions, "now" | "onWake" | "onReport">;

// Only the host selects a private space. This key is not an authentication credential.
export async function openPrivateSpace(directory: string, space: string, host: Host = {}) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(space)) throw new Error("Invalid private space");
  const registry = createRegistry();
  registry.install(defineExtension({ name: "omm", tasks: [deliverReport] }));
  const options = { ...host, registry, models: createModels() };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const db = await openNodeSqliteDatabase(join(directory, `space-${space}.sqlite`), {
    busyTimeoutMs: 0,
  });
  let harness: Harness;
  try {
    // A Harness caches task state. Keep a single writer for the lifetime of this open space.
    await db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;");
    harness = await Harness.open(await SqliteStorage.open(db), options, context);
  } catch (error) {
    await db.close();
    throw error;
  }

  try {
    const reports = await privateReports(harness, host.now ?? Date.now);
    harness.resume();
    return {
      ...reports,
      wake: () => harness.wake(),
      resume: () => harness.resume(),
      close: () => harness.close(context),
    };
  } catch (error) {
    await harness.close(context);
    throw error;
  }
}
