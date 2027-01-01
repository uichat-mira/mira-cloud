import { modelCenter } from "../models/center.js";
import { modelEndpoints } from "../models/endpoint.js";
import { modelRoutes } from "../models/routes.js";
import { Limit } from "../host/usage.js";
import { target } from "../sources/readers.js";
import { stream } from "hono/streaming";
import type { LanguageModel } from "@mira-cloud/omm-runtime";
import { configuredModel, planner } from "../planning/service.js";
import { requestPlan } from "../planning/plan.js";
import { bodyLimit } from "hono/body-limit";
import { command, edits } from "../host/commands.js";
import type { HostOptions } from "../host/host.js";
import { Busy, Lost } from "../host/queue.js";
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
import { loginLimiter } from "./limiter.js";
import { store } from "./store.js";
import { sessions } from "./sessions.js";

export async function identity(
  db: CoreDb,
  config: Configuration,
  send: typeof fetch = fetch,
  now = Date.now,
  hostOptions?: HostOptions,
  displayName?: (subject: string) => string | undefined,
  model?: LanguageModel,
  endpoints?: readonly string[],
) {
  const repository = store(db, config);
  await repository.ready();
  const client = platform(config, send, now);
  if (endpoints && (!hostOptions || model)) throw new Error("Choose one model configuration");
  const center = endpoints
    ? modelCenter(repository, now, endpoints, hostOptions?.monthlyTokens)
    : undefined;
  await center?.ready();
  const active = center ?? model;
  const planning =
    hostOptions && active ? planner(repository, active, now, hostOptions.monthlyTokens) : undefined;
  const host = hostOptions
    ? (await import("../host/host.js")).spaceHost(repository, client, config, {
        ...hostOptions,
        ...(center ? { bindBrief: center.bindBrief } : {}),
        ...(planning ? { synthesize: planning.synthesize } : {}),
        now,
      })
    : undefined;
  return {
    origin: config.origin,
    limiter: config.admission ? loginLimiter(now) : undefined,
    displayName,
    center,
    planning,
    host,
    collecting: !!hostOptions?.serviceFetch,
    sessions: sessions(repository, client, config, now, host, hostOptions?.serviceFetch),
  };
}
export async function configuredIdentity(db: CoreDb | undefined, env: NodeJS.ProcessEnv) {
  const mode = env["OMM_HOST"] ?? "off";
  const endpoints = modelEndpoints(env);
  if (
    mode !== "private" &&
    Object.keys(env).some(
      (k) =>
        k.startsWith("OMM_SERVER_MODEL") ||
        [
          "OMM_MONTHLY_TOKENS",
          "OMM_ADMISSION_FILE",
          "MIRA_CLOUD_KEY_FILE",
          "OMM_SEAL_KEY_FILE",
        ].includes(k),
    )
  )
    throw new Error("Private host required");
  if (mode === "private") {
    if (!db) throw new Error("Missing private database");
    const { privateSettings } = await import("./private.js");
    const { config, monthlyTokens } = await privateSettings(env);
    const { serverModel } = await import("../planning/server-model.js");
    const { publicMcp } = await import("../sources/public-mcp.js");
    return identity(
      db,
      config,
      fetch,
      Date.now,
      { ...(monthlyTokens === undefined ? {} : { monthlyTokens }), serviceFetch: publicMcp },
      undefined,
      await serverModel(env),
      endpoints,
    );
  }
  if (env["NODE_ENV"] === "production" && env["OMM_IDENTITY"] === "on")
    throw new Error("Production identity requires an explicitly provisioned private host");
  if (
    mode !== "off" &&
    (mode !== "isolated" || env["OMM_IDENTITY"] !== "on" || env["NODE_ENV"] === "production")
  )
    throw new Error("Isolated host requires non-production identity");
  if (!env["OMM_IDENTITY"] || env["OMM_IDENTITY"] === "off") return;
  if (!db || env["OMM_IDENTITY"] !== "on") throw new Error("Invalid identity setup");
  return identity(
    db,
    configuration(env),
    fetch,
    Date.now,
    mode === "isolated" ? {} : undefined,
    undefined,
    configuredModel(env),
    endpoints,
  );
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
    const writing =
      provider.host &&
      [
        "/api/v1/briefings",
        "/api/v1/desk",
        "/api/v1/plans",
        "/api/v1/services/readers",
        "/api/v1/models",
        "/api/v1/models/discover",
        "/api/v1/models/probe",
        "/api/v1/models/chat",
      ].includes(c.req.path);
    const callback = c.req.path === "/api/v1/auth/callback";
    if (
      !callback &&
      (new URL(c.req.url).search ||
        c.req.header("x-omm-request") !== "1" ||
        (c.req.method === "POST" &&
          (c.req.header("origin") !== provider.origin ||
            (!writing && c.req.raw.body !== null && c.req.header("content-length") !== "0"))))
    ) {
      return c.json({ error: { code: "INVALID_REQUEST", requestId: c.get("requestId") } }, 403);
    }
    return next();
  });
  app.post("/auth/login", async (c) => {
    const retry = provider.limiter?.login();
    if (retry) {
      c.header("Retry-After", String(retry));
      return c.json({ error: { code: "RATE_LIMITED", requestId: c.get("requestId") } }, 429);
    }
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
      if (provider.limiter && !c.get("slot")) throw new Expired();
      const retry = provider.limiter?.callback();
      if (retry) {
        // Keep the browser on a clean URL even when this callback is refused.
        c.header("Retry-After", String(retry));
        return c.redirect("/account?result=failed", 303);
      }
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
  if (provider.center && provider.host)
    app.route("/models", modelRoutes(provider.center, api, provider.host));
  app.get("/session", async (c) => {
    const account = await api.account(c.get("slot"), provider.center?.describe);
    return c.json({
      ...account,
      ...(provider.center ? {} : { planner: provider.planning?.name }),
      ...(provider.planning ? { metered: true } : {}),
      ...(provider.planning && provider.collecting && (!provider.center || account.briefModel)
        ? { briefing: true }
        : {}),
      ...(provider.collecting ? { collecting: true } : {}),
      displayName: provider.displayName?.(account.subject),
    });
  });
  app.get("/services", async (c) =>
    c.json({ services: await api.list(c.get("slot"), c.get("epoch")) }),
  );
  if (provider.collecting) {
    app.post("/services/readers", bodyLimit({ maxSize: 1024 }), async (c) => {
      if (c.req.header("content-type")?.split(";")[0] !== "application/json")
        return c.json({ error: { code: "JSON_REQUIRED" } }, 415);
      const parsed = target.safeParse(await c.req.json<unknown>().catch(() => null));
      if (!parsed.success) return c.json({ error: { code: "INVALID_SOURCE" } }, 400);
      return c.json(await api.readers(c.get("slot"), c.get("epoch"), parsed.data));
    });
  }
  const plans = provider.planning;
  if (plans) {
    app.get("/usage", async (c) => {
      const access = await api.prepare(c.get("slot"), c.get("epoch"), null);
      const summary = await plans.summary(access.owner);
      await access.valid();
      return c.json(summary);
    });
    app.post("/plans", bodyLimit({ maxSize: 16384 }), async (c) => {
      if (c.req.header("content-type")?.split(";")[0] !== "application/json")
        return c.json({ error: { code: "JSON_REQUIRED" } }, 415);
      const parsed = requestPlan.safeParse(await c.req.json<unknown>().catch(() => null));
      if (!parsed.success) return c.json({ error: { code: "INVALID_PLAN" } }, 400);
      const access = await api.prepare(c.get("slot"), c.get("epoch"), parsed.data.sourceId);
      c.header("Content-Type", "application/x-ndjson; charset=utf-8");
      c.header("X-Accel-Buffering", "no");
      return stream(c, async (out) => {
        const ctl = new AbortController();
        out.onAbort(() => ctl.abort());
        const signal = AbortSignal.any([c.req.raw.signal, ctl.signal]);
        const write = (event: object) => out.write(JSON.stringify(event) + "\n");
        try {
          await write({ event: "start" });
          const done = await plans.generate(parsed.data, access, signal, (goal) => {
            if (!signal.aborted) void write({ event: "preview", goal });
          });
          if (!signal.aborted) await write({ event: "complete", ...done });
        } catch (e) {
          if (!signal.aborted)
            await write({
              event: "error",
              code:
                e instanceof Expired
                  ? "expired"
                  : e instanceof Busy
                    ? "busy"
                    : e instanceof Limit
                      ? "limit"
                      : "unavailable",
            });
        }
      });
    });
  }
  if (provider.host) {
    app.get("/desk", async (c) => c.json(await api.desk(c.get("slot"), c.get("epoch"))));
    app.post("/desk", bodyLimit({ maxSize: 32768 }), async (c) => {
      if (c.req.header("content-type")?.split(";")[0] !== "application/json")
        return c.json({ error: { code: "JSON_REQUIRED" } }, 415);
      const parsed = edits.safeParse(await c.req.json<unknown>().catch(() => null));
      if (!parsed.success) return c.json({ error: { code: "INVALID_EDIT" } }, 400);
      return c.json(await api.desk(c.get("slot"), c.get("epoch"), parsed.data));
    });
    app.post("/briefings", bodyLimit({ maxSize: 98304 }), async (c) => {
      if (c.req.header("content-type")?.split(";")[0] !== "application/json")
        return c.json({ error: { code: "JSON_REQUIRED" } }, 415);
      const parsed = command.safeParse(await c.req.json<unknown>().catch(() => null));
      if (!parsed.success) return c.json({ error: { code: "INVALID_AGREEMENT" } }, 400);
      return c.json(await api.submit(c.get("slot"), c.get("epoch"), parsed.data));
    });
  }
  app.get("/reports/:key", async (c) => {
    const key = c.req.param("key");
    if (key.length > 256 || key.includes("\0")) return c.notFound();
    const value = await api.report(c.get("slot"), c.get("epoch"), key);
    return value ? c.json(value) : c.notFound();
  });
  app.onError((error, c) => {
    if (error instanceof Busy || error instanceof Lost) {
      c.header("Retry-After", "2");
      return c.json({ error: { code: "SPACE_BUSY", requestId: c.get("requestId") } }, 503);
    }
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
