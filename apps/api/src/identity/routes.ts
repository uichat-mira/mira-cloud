import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { CoreDb } from "../db/client.js";
import {
  configuration,
  platform,
  digest,
  Changed,
  Expired,
  Reconnect,
  type Configuration,
} from "./platform.js";
import { store } from "./store.js";
import { sessions } from "./sessions.js";

export async function identity(
  db: CoreDb,
  config: Configuration,
  send: typeof fetch = fetch,
  now = Date.now,
) {
  const repository = store(db, config);
  await repository.ready();
  return {
    origin: config.origin,
    sessions: sessions(repository, platform(config, send, now), config, now),
  };
}
export async function configuredIdentity(db: CoreDb | undefined, env: NodeJS.ProcessEnv) {
  if (!env["OMM_IDENTITY"] || env["OMM_IDENTITY"] === "off") return;
  if (!db || env["OMM_IDENTITY"] !== "on") throw new Error("Invalid identity setup");
  return identity(db, configuration(env));
}
export type Identity = Awaited<ReturnType<typeof identity>>;
const cookie = "__Host-omm";
const options = { httpOnly: true, secure: true, sameSite: "Lax", path: "/" } as const;

export function routes(provider: Identity) {
  const app = new Hono<{ Variables: { slot: string; epoch: string; requestId: string } }>();
  const api = provider.sessions;
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    const raw = getCookie(c, cookie);
    c.set("slot", raw && /^[\w-]{43}$/.test(raw) ? digest(raw) : "");
    c.set("epoch", c.req.header("x-omm-session") ?? "");
    const callback = c.req.path === "/api/v1/auth/callback";
    if (
      !callback &&
      (new URL(c.req.url).search ||
        c.req.header("x-omm-request") !== "1" ||
        (c.req.method === "POST" &&
          (c.req.header("origin") !== provider.origin ||
            (c.req.raw.body !== null && c.req.header("content-length") !== "0"))))
    ) {
      return c.json({ error: { code: "INVALID_REQUEST", requestId: c.get("requestId") } }, 403);
    }
    return next();
  });
  app.post("/auth/login", async (c) => {
    const login = await api.begin(c.get("slot"));
    setCookie(c, cookie, login.cookie, { ...options, maxAge: 3900 });
    return c.json({ url: login.url });
  });
  app.post("/auth/offline", async (c) =>
    c.json({ url: await api.offline(c.get("slot"), c.get("epoch")) }),
  );
  app.get("/auth/callback", async (c) => {
    const q = new URL(c.req.url).searchParams;
    try {
      if (
        c.req.method !== "GET" ||
        q.getAll("state").length !== 1 ||
        q.getAll("code").length > 1 ||
        (q.has("error") && q.has("code"))
      )
        throw new Expired();
      const code = q.get("code") ?? "";
      if (code && !/^mca_v1\.[\w-]{22}\.[\w-]{43}$/.test(code)) throw new Expired();
      await api.finish(c.get("slot"), q.get("state") ?? "", code);
      return c.redirect("/account?result=ok", 303);
    } catch {
      return c.redirect("/account?result=failed", 303);
    }
  });
  app.post("/auth/logout", async (c) => {
    await api.logout(c.get("slot"), c.get("epoch"));
    deleteCookie(c, cookie, options);
    return c.body(null, 204);
  });
  app.post("/auth/stop", async (c) => {
    await api.stop(c.get("slot"), c.get("epoch"));
    return c.body(null, 204);
  });
  app.get("/session", async (c) => c.json(await api.account(c.get("slot"))));
  app.get("/services", async (c) =>
    c.json({ services: await api.list(c.get("slot"), c.get("epoch")) }),
  );
  app.get("/reports/:key", async (c) => {
    const key = c.req.param("key");
    if (key.length > 256 || key.includes("\0")) return c.notFound();
    const value = await api.report(c.get("slot"), c.get("epoch"), key);
    return value ? c.json(value) : c.notFound();
  });
  app.onError((error, c) => {
    const [code, status] =
      error instanceof Expired
        ? (["LOGIN_REQUIRED", 401] as const)
        : error instanceof Reconnect
          ? (["REAUTHORIZE", 409] as const)
          : error instanceof Changed
            ? (["BINDING_CHANGED", 409] as const)
            : (["IDENTITY_UNAVAILABLE", 503] as const);
    return c.json({ error: { code, requestId: c.get("requestId") } }, status);
  });
  return app;
}
