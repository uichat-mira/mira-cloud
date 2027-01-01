import { Hono } from "hono";
import type { SpaceHost } from "../host/host.js";
import { chatCommand, conversations } from "./chat.js";
import { bodyLimit } from "hono/body-limit";
import { Limit, Pending } from "../host/usage.js";
import { Busy } from "../host/queue.js";
import { Changed, Expired } from "../identity/platform.js";
import type { sessions } from "../identity/sessions.js";
import { discovery, probe, submission, InvalidSettings } from "./contract.js";
import type { ModelCenter } from "./center.js";

type Environment = { Variables: { slot: string; epoch: string; requestId: string } };
export function modelRoutes(
  center: ModelCenter,
  api: ReturnType<typeof sessions>,
  host: SpaceHost,
) {
  const chat = conversations(center, host);
  const app = new Hono<Environment>();
  app.use(
    "*",
    bodyLimit({
      maxSize: 131072,
      onError: (c) => c.json({ error: { code: "REQUEST_TOO_LARGE" } }, 413),
    }),
  );
  app.use("*", async (c, next) => {
    if (
      c.req.method === "POST" &&
      c.req.header("content-type")?.split(";")[0] !== "application/json"
    )
      return c.json({ error: { code: "JSON_REQUIRED" } }, 415);
    return next();
  });
  app.get("/", async (c) => {
    const actor = await api.prepare(c.get("slot"), c.get("epoch"), null);
    return c.json(await center.view(actor));
  });
  app.post("/", async (c) => {
    const parsed = submission.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) throw new InvalidSettings();
    const actor = await api.prepare(c.get("slot"), c.get("epoch"), null);
    return c.json(await center.view(actor, parsed.data));
  });
  app.post("/discover", async (c) => {
    const parsed = discovery.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) throw new InvalidSettings();
    const actor = await api.prepare(c.get("slot"), c.get("epoch"), null);
    return c.json(await center.discover(actor, parsed.data, c.req.raw.signal));
  });
  app.get("/chat", async (c) => {
    const actor = await api.prepare(c.get("slot"), c.get("epoch"), null);
    return c.json(await chat.read(actor));
  });
  app.post("/chat", async (c) => {
    const parsed = chatCommand.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) throw new InvalidSettings();
    const actor = await api.prepare(c.get("slot"), c.get("epoch"), null);
    return c.json(await chat.change(actor, parsed.data, c.req.raw.signal));
  });
  app.post("/probe", async (c) => {
    const parsed = probe.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) throw new InvalidSettings();
    const actor = await api.prepare(c.get("slot"), c.get("epoch"), null);
    return c.json(await center.test(actor, parsed.data, c.req.raw.signal));
  });
  app.onError((err, c) => {
    const [code, status] =
      err instanceof Expired
        ? (["LOGIN_REQUIRED", 401] as const)
        : err instanceof Limit
          ? (["MODEL_LIMIT", 429] as const)
          : err instanceof Changed || err instanceof Pending
            ? (["MODEL_CHANGED", 409] as const)
            : err instanceof InvalidSettings
              ? (["INVALID_MODEL", 400] as const)
              : err instanceof Busy
                ? (["MODEL_BUSY", 503] as const)
                : (["MODEL_UNAVAILABLE", 503] as const);
    return c.json({ error: { code, requestId: c.get("requestId") } }, status);
  });
  return app;
}
