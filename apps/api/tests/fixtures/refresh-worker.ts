// Separate Node process with its own pg pool and no in-memory coordination.
import { createDbContext } from "../../src/db/client.js";
import { configuration, platform } from "../../src/identity/platform.js";
import { store } from "../../src/identity/store.js";
import { hosting } from "../../src/identity/hosting.js";
import { z } from "zod";

const input = z.object({
  owner: z.string(),
  id: z.uuid(),
  time: z.number(),
  url: z.string(),
  crash: z.boolean(),
});
const ctx = createDbContext();
if (!ctx) throw new Error("No test database");
const cfg = configuration(process.env);
process.once("message", (message: unknown) => {
  const p = input.parse(message);
  const clock = () => p.time;
  const client = platform(
    cfg,
    (url, options) => fetch(String(url).replace(cfg.auth, p.url), options),
    clock,
  );
  const original = client.rotate;
  if (p.crash)
    client.rotate = async (refresh) => {
      await original(refresh);
      process.exit(79);
    };
  const host = hosting(store(ctx.db, cfg), client, clock);
  void Promise.all(Array.from({ length: 25 }, () => host.access({ owner: p.owner, id: p.id })))
    .then(
      () => {
        process.exitCode = 0;
      },
      () => {
        process.exitCode = 1;
      },
    )
    .finally(async () => {
      await ctx.close();
      process.disconnect();
    });
});
process.send?.("ready");
