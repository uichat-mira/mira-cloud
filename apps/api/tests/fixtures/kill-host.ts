import { z } from "zod";
import { createDbContext } from "../../src/db/client.js";
import { configuration } from "../../src/identity/platform.js";
import { identity } from "../../src/identity/routes.js";

// Cross-process crash harness. Only the test double for the remote identity
// endpoint lives in the parent. The child owns the real PostgreSQL and Pi writes.
const args = z.object({
  stage: z.string(),
  time: z.number(),
  origin: z.string(),
  owner: z.string(),
  key: z.string(),
  delivery: z.boolean(),
});
process.once("message", (message: unknown) => {
  void (async () => {
    const p = args.parse(message);
    const ctx = createDbContext()!;
    const cfg = configuration(process.env);
    const { host } = await identity(
      ctx.db,
      cfg,
      (u, o) => fetch(String(u).replace(cfg.auth, p.origin), o),
      () => p.time,
      {
        observe(stage) {
          if (stage === p.stage) process.kill(process.pid, "SIGKILL");
        },
      },
    );
    if (p.delivery) await host!.scanOnce();
    else
      await host!.dispatch(
        p.owner,
        {
          action: "schedule",
          occurrence: p.key,
          dueAt: p.time + 10000,
          content: { kind: "receipt", body: "persisted" },
        },
        async () => {},
      );
    await ctx.close();
    process.exit(2);
  })();
});
