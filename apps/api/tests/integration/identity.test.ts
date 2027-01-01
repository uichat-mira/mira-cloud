import { modelFixture } from "./model-fixture.js";
import { newsFixture } from "./source-fixture.js";
import { usage, Limit, Pending } from "../../src/host/usage.js";
import { wakeIndex, Lost } from "../../src/host/queue.js";
import type { SpaceHost, Stage } from "../../src/host/host.js";
import { fork } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createDbContext } from "../../src/db/client.js";
import { browsers, spaces, terminals } from "../../src/db/schema.js";
import {
  Changed,
  configuration,
  DeploymentRejected,
  digest,
  Expired,
  ownerOf,
  platform,
  random,
  Reconnect,
  type Tokens,
} from "../../src/identity/platform.js";
import { identity } from "../../src/identity/routes.js";
import { store } from "../../src/identity/store.js";
import { hosting } from "../../src/identity/hosting.js";

const admin = createDbContext()!;
const role = "omm_test_" + randomBytes(8).toString("hex");
const connection = new URL(process.env["DATABASE_URL"]!);
connection.searchParams.set("options", "-c role=" + role);
const env = {
  ...process.env,
  DATABASE_URL: connection.href,
  DB_POOL_MAX: "1",
  OMM_ORIGIN: "https://space.example",
  MIRA_AUTH_ORIGIN: "https://auth.example",
  MIRA_CLOUD_CLIENT: "mira-cloud:omm",
  MIRA_CLOUD_DEPLOYMENT: "omm-local",
  MIRA_CLOUD_KEY: random(),
  OMM_SEAL_KEY: random(),
  OMM_SPACE_ROOT: "/",
  OMM_NODE: "test-" + randomBytes(5).toString("hex"),
  OMM_VOLUME: randomUUID(),
};
const ctx = createDbContext(env)!;
let now = Date.now();
const clock = () => now;
const cfg = configuration(env);
const db = store(ctx.db, cfg);
const owner = (subject: string) => ownerOf({ issuer: "mira:cloud-auth", subject });
const accounts = [
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
] as const;
const [alice, bob, carol, dave, ellen, author, neighbor, speaker] = accounts;
const active = new Map<string, Tokens>();
const codes = new Map<string, Tokens>();
const refreshed = new Set<string>();
let unavailable = false;
let enabled: string[] = [];
let manifestRevision = 1;
let lost = false,
  rotations = 0;
function issue(subject: string, offline: boolean, id: string = randomUUID()): Tokens {
  const base = {
    issuer: "mira:cloud-auth",
    subject,
    audience: cfg.client,
    deploymentId: cfg.deployment,
    terminalId: id,
    expiresAt: new Date(now + 3600000).toISOString(),
    access_token: "mta_v1." + random(),
    token_type: "Bearer",
    expires_in: 3600,
  } as const;
  const t: Tokens = offline
    ? {
        ...base,
        purpose: "offline",
        scope: "offline_access",
        refresh_token: "mtr_v1." + random(),
        refreshExpiresAt: new Date(now + 86400000).toISOString(),
        refreshAbsoluteExpiresAt: "2099-01-01T00:00:00.000Z",
      }
    : { ...base, purpose: "interactive" };
  active.set(t.access_token, t);
  return t;
}
function verify(token: string) {
  const t = active.get(token);
  if (!t) return new Response(null, { status: 401 });
  const { issuer, subject, audience, deploymentId, terminalId, purpose, expiresAt } = t;
  return Response.json({ issuer, subject, audience, deploymentId, terminalId, purpose, expiresAt });
}
async function rotate(token: string) {
  rotations++;
  const old = [...active.values()].find(
    (t) => t.purpose === "offline" && t.refresh_token === token,
  );
  if (!old || refreshed.has(token)) return new Response(null, { status: 400 });
  refreshed.add(token);
  active.delete(old.access_token);
  const fresh = issue(old.subject, true, old.terminalId);
  await delay(80);
  if (lost) throw new Error("lost response");
  return Response.json(fresh);
}
const news = newsFixture();
const send: typeof fetch = async (url, init) => {
  const headers = new Headers(init?.headers);
  if (headers.get("x-mira-cloud-key") !== env.MIRA_CLOUD_KEY) throw new Error("wrong client");
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
  const access = headers.get("authorization")?.slice(7) ?? "";
  if (String(url).endsWith("/session"))
    return unavailable ? new Response(null, { status: 503 }) : verify(access);
  if (String(url).endsWith("/services/instance-news/news/credential")) {
    if (!active.has(access) || !enabled.includes("news"))
      return new Response(null, { status: 403 });
    return news.issue(body, now);
  }
  if (String(url).endsWith("/services")) {
    const entries = enabled.map((serviceId) => ({
      appId: "instance-" + serviceId,
      serviceId,
      revision: 1,
      manifestRevision,
      resource: "https://" + serviceId + ".example/mcp",
    }));
    return Response.json({
      services: entries.map((e) => ({
        ...e,
        name: e.serviceId,
        projectId: e.serviceId,
        appName: e.serviceId,
        type: "mcp",
        scopes: [],
        protocol: {
          name: "mcp",
          version: "2026-07-28",
          endpoint: e.serviceId === "news" ? e.resource + "/http" : e.resource,
        },
      })),
      compatibility: entries.map((e) => ({
        ...e,
        status: "available",
        reason: "unrestricted",
        compatibilityRevision: digest(e.appId),
      })),
    });
  }
  if (String(url).endsWith("/revoke")) {
    for (const t of active.values())
      if (
        t.access_token === body["token"] ||
        (t.purpose === "offline" && t.refresh_token === body["token"])
      )
        active.delete(t.access_token);
    return new Response(null, { status: 200 });
  }
  if (body["refresh_token"]) return rotate(body["refresh_token"]);
  const code = body["code"] ?? "";
  const t = codes.get(code);
  codes.delete(code);
  return t ? Response.json(t) : new Response(null, { status: 400 });
};
const host = hosting(db, platform(cfg, send, clock), clock);
const modelInputs: string[] = [];
const model = {
  name: "isolated",
  async generate({ input, preview }: { input: string; preview: (s: string) => void }) {
    modelInputs.push(input);
    const text = JSON.stringify(
      input.includes('"facts":')
        ? { highlights: [{ ref: 1, summary: "隔离订阅发布了更新。" }] }
        : { goal: "带钥匙", kind: "note", focus: "", question: "" },
    );
    preview(text);
    return { text, inputTokens: 20, outputTokens: 12 };
  },
};
let app: ReturnType<typeof createApp>;
let runner: SpaceHost;
let observe: ((stage: Stage) => Promise<void>) | undefined;
const slots = new Set<string>();
beforeAll(async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "omm-t3-")));
  cfg.disk.directory = env.OMM_SPACE_ROOT = directory;
  await writeFile(join(directory, ".omm-volume"), cfg.disk.volume);
  await admin.pool.query("CREATE ROLE " + role + " NOLOGIN NOSUPERUSER NOBYPASSRLS");
  await admin.pool.query(
    "GRANT SELECT,INSERT,UPDATE,DELETE ON omm_spaces,omm_terminals,omm_browsers TO " + role,
  );
  await admin.pool.query(
    "GRANT SELECT,INSERT,UPDATE ON omm_wakes,omm_charges,omm_model_settings TO " + role,
  );
  await admin.pool.query("GRANT SELECT ON omm_host_inventory TO " + role);
  const id = await identity(
    ctx.db,
    cfg,
    send,
    clock,
    { observe: (s) => observe?.(s), serviceFetch: news.serviceFetch },
    undefined,
    model,
  );
  runner = id.host!;
  app = createApp({ identity: id });
});
afterAll(async () => {
  await runner?.close();
  await ctx.close();
  if (env.OMM_SPACE_ROOT !== "/") await rm(env.OMM_SPACE_ROOT, { recursive: true });
  await admin.pool.query("DELETE FROM omm_browsers WHERE slot=ANY($1)", [[...slots]]);
  await admin.pool.query("DELETE FROM omm_wakes WHERE node=$1", [cfg.disk.node]);
  await admin.pool.query(
    "REVOKE ALL ON omm_wakes,omm_charges,omm_model_settings,omm_host_inventory FROM " + role,
  );
  for (const table of ["omm_model_settings", "omm_charges", "omm_terminals", "omm_spaces"])
    await admin.pool.query("DELETE FROM " + table + " WHERE owner=ANY($1)", [accounts.map(owner)]);
  await admin.pool.query("REVOKE ALL ON omm_spaces,omm_terminals,omm_browsers FROM " + role);
  await admin.pool.query("DROP ROLE " + role);
  await admin.close();
});
function browser(client = app) {
  let cookie = "",
    epoch = "";
  const call = (path: string, method = "GET", origin = cfg.origin) =>
    client.request("/api/v1/" + path, {
      method,
      headers: { origin, cookie, "x-omm-request": "1", "x-omm-session": epoch },
    });
  async function login(
    subject: string,
    offline = false,
    wrong = false,
    beforeCallback?: () => Promise<void>,
  ) {
    const response = await call(offline ? "auth/offline" : "auth/login", "POST");
    expect(response.status).toBe(200);
    if (!offline) {
      const raw = response.headers.get("set-cookie")!;
      expect(raw).toContain("Secure");
      expect(raw).toContain("HttpOnly");
      cookie = raw.split(";")[0]!;
      slots.add(digest(cookie.split("=")[1]!));
    }
    const url = new URL(((await response.json()) as { url: string }).url);
    expect(url.searchParams.has("scope")).toBe(offline);
    const code = "mca_v1." + randomBytes(16).toString("base64url") + "." + random();
    const t = issue(subject, offline);
    codes.set(code, t);
    const path = "auth/callback?code=" + code + "&state=";
    expect((await call(path + random())).headers.get("location")).toContain("failed");
    expect(codes.has(code)).toBe(true);
    const valid = path + url.searchParams.get("state");
    await beforeCallback?.();
    const result = await call(valid);
    expect(result.headers.get("location")).toBe("/account?result=" + (wrong ? "failed" : "ok"));
    expect((await call(valid)).headers.get("location")).toContain("failed");
    if (!wrong) {
      const status = await call("session");
      const text = await status.text();
      expect(status.status).toBe(200);
      expect(text).not.toMatch(/mta_v1|mtr_v1|refresh_token/);
      const data = JSON.parse(text) as { epoch: string; subject: string };
      expect(data.subject).toBe(subject);
      epoch = data.epoch;
    }
    return { owner: owner(subject), id: t.terminalId };
  }
  const post = async (body: unknown, path = "briefings") =>
    client.request("/api/v1/" + path, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        origin: cfg.origin,
        cookie,
        "x-omm-request": "1",
        "x-omm-session": epoch,
        "content-type": "application/json",
      },
    });
  return { login, call, post };
}

it("provisions once, scopes a reused connection, denies foreign identifiers and keeps the browser opaque", async () => {
  const a = browser(),
    b = browser();
  await Promise.all([a.login(alice), browser().login(alice), b.login(bob)]);
  const ids: string[] = [];
  for (const subject of [alice, bob, alice]) {
    const rows = await db.scoped({ owner: owner(subject) }, (tx) => tx.select().from(spaces));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.owner).toBe(owner(subject));
    ids.push(rows[0]!.id);
    expect(await ctx.db.select().from(spaces)).toEqual([]);
  }
  expect(ids[0]).toBe(ids[2]);
  expect(ids[0]).not.toBe(ids[1]);
  expect(await ctx.db.select().from(browsers)).toEqual([]);
  await expect(
    db.scoped({ owner: owner(alice) }, (tx) => tx.update(spaces).set({ owner: "wrong" })),
  ).rejects.toThrow();
  expect((await a.call("reports/unknown")).status).toBe(404);
  // Seed two legacy reports directly to verify that the HTTP read path stays compatible.
  const { openPrivateSpace } = await import("../../../../packages/omm-runtime/dist/space.js");
  const occurrence = "day/1";
  for (const [i, body] of ["A's private report", "B's private report"].entries()) {
    let time = 100;
    const space = await openPrivateSpace(cfg.disk.directory, ids[i]!, {
      now: () => time,
      onWake: () => {},
    });
    try {
      await space.schedule({ occurrence, dueAt: 200 });
      await space.prepare(occurrence, body);
      time = 250;
      space.resume();
      await space.cancel(occurrence);
    } finally {
      await space.close();
    }
  }
  const path = "reports/" + encodeURIComponent(occurrence);
  expect(await (await a.call(path)).json()).toMatchObject({ body: "A's private report" });
  expect(await (await b.call(path)).json()).toMatchObject({ body: "B's private report" });
  expect((await b.call(path + "?space=" + ids[0])).status).toBe(403);
  expect((await b.call("services?owner=" + alice)).status).toBe(403);

  expect((await b.call("auth/logout", "POST", "https://other.example")).status).toBe(403);
  expect((await a.call("session")).headers.get("cache-control")).toContain("no-store");
  await a.login(bob, true, true);
  expect(await db.scoped({ owner: owner(bob) }, (tx) => tx.select().from(terminals))).toEqual([]);
  const grant = await a.login(alice, true);
  expect((await a.call("auth/logout", "POST")).status).toBe(204);
  expect((await a.call("session")).status).toBe(401);
  expect((await host.access(grant)).subject).toBe(alice);
  const replacement = browser();
  await replacement.login(alice);
  const next = await replacement.login(alice, true);
  await expect(host.access(grant)).rejects.toThrow(Expired);
  const stale = browser();
  await stale.login(alice);
  const late = await stale.login(alice, true, true, async () => {
    expect((await replacement.call("auth/stop", "POST")).status).toBe(204);
  });
  await expect(host.access(late)).rejects.toThrow(Expired);
  await expect(host.access(next)).rejects.toThrow(Expired);
  expect((await replacement.call("services")).status).toBe(200);
  const rows = await admin.pool.query("SELECT binding FROM omm_browsers WHERE slot=ANY($1)", [
    [...slots],
  ]);
  expect(JSON.stringify(rows.rows)).not.toMatch(/mta_v1|mtr_v1|access_token/);
  await expect(store(admin.db, cfg).ready()).rejects.toThrow();
});

it("merges 50 demands across two processes, never retries a lost result or a crashed claim", async () => {
  async function grant(subject: string) {
    const b = browser();
    await b.login(subject);
    const g = await b.login(subject, true);
    await b.call("auth/logout", "POST");
    return g;
  }
  const c = await grant(carol),
    d = await grant(dave),
    e = await grant(ellen);
  now += 3601000;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const response =
      req.method === "POST"
        ? await rotate((JSON.parse(body) as { refresh_token: string }).refresh_token)
        : verify(req.headers.authorization?.slice(7) ?? "");
    res.writeHead(response.status, { "content-type": "application/json" });
    res.end(await response.text());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error();
  const url = "http://127.0.0.1:" + addr.port;
  async function workers(g: typeof c, crash = false) {
    const children = Array.from({ length: crash ? 1 : 2 }, () =>
      fork(new URL("../fixtures/refresh-worker.ts", import.meta.url), [], {
        env,
        execArgv: ["--import", "tsx"],
      }),
    );
    const done = Promise.all(children.map((child) => once(child, "exit")));
    try {
      await Promise.all(
        children.map((child) =>
          Promise.race([
            once(child, "message"),
            once(child, "exit").then(() => {
              throw new Error("worker startup failed");
            }),
          ]),
        ),
      );
      for (const child of children) child.send({ ...g, url, crash, time: now });
      expect((await done).map((x) => x[0])).toEqual(crash ? [79] : [0, 0]);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill();
    }
  }
  try {
    const rejected = hosting(
      db,
      platform(
        cfg,
        async () =>
          Response.json({ error: { code: "OAUTH_UNAUTHORIZED_CLIENT" } }, { status: 401 }),
        clock,
      ),
      clock,
    );
    await expect(rejected.access(c)).rejects.toThrow(DeploymentRejected);
    expect(rotations).toBe(0);
    await workers(c);
    expect(rotations).toBe(1);
    const [row] = await db.scoped(c, (tx) =>
      tx.select().from(terminals).where(eq(terminals.id, c.id)),
    );
    expect(row?.version).toBe(2);
    expect(row?.sealed).not.toContain("mtr_v1");
    await workers(d, true);
    now += 16000;
    await expect(host.access(d)).rejects.toThrow(Reconnect);
    expect(rotations).toBe(2);
    lost = true;
    await expect(host.access(e)).rejects.toThrow(Reconnect);
    lost = false;
    await expect(host.access(e)).rejects.toThrow(Reconnect);
    expect(rotations).toBe(3);
    expect((await host.access(c)).subject).toBe(carol);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}, 30000);

it("accepts 100 identical POSTs, fences stale closes and recovers a missing index without advancing a cold view", async () => {
  const a = browser(),
    b = browser();
  await a.login(alice);
  await b.login(bob);
  const cmd = {
    action: "schedule",
    occurrence: "receipt-1",
    dueAt: now + 20000,
    content: { kind: "receipt", body: "A only" },
  };
  expect((await a.post(cmd)).status).toBe(409);
  await a.login(alice, true);
  await b.login(bob, true);
  const responses = await Promise.all(Array.from({ length: 100 }, () => a.post(cmd)));
  expect(new Set(responses.map((r) => r.status))).toEqual(new Set([200]));
  expect((await a.post({ ...cmd, content: { kind: "receipt", body: "other" } })).status).toBe(409);
  expect((await a.post({ ...cmd, owner: bob })).status).toBe(400);
  expect((await b.post({ ...cmd, content: { kind: "receipt", body: "B only" } })).status).toBe(200);
  const index = wakeIndex(db, cfg.disk.node, clock);
  const ownerA = owner(alice);
  const target = { owner: ownerA, spaceId: (await index.locate(ownerA)).id };
  const row = async () =>
    (await admin.pool.query("select * from omm_wakes where space_id=$1", [target.spaceId])).rows[0];
  expect((await row()).next_wake_at.getTime()).toBe(cmd.dueAt);
  now = cmd.dueAt + 10;
  expect(await (await a.call("reports/receipt-1")).json()).toMatchObject({
    body: null,
    status: "ready",
  });
  expect((await row()).next_wake_at.getTime()).toBe(cmd.dueAt);
  await runner.scanOnce();
  expect(await (await a.call("reports/receipt-1")).json()).toMatchObject({
    body: "A only",
    deliveredAt: now,
  });
  expect(await (await b.call("reports/receipt-1")).json()).toMatchObject({
    body: "B only",
    deliveredAt: now,
  });
  for (const phase of ["settled", "closing", "closed"]) {
    observe = async (stage) => {
      if (stage === phase) await index.signal(target);
    };
    expect((await a.post(cmd)).status).toBe(200);
    expect((await row()).dirty).toBe(true);
    observe = undefined;
    await runner.scanOnce();
    expect((await row()).dirty).toBe(false);
  }
  const old = await index.claim(target, true);
  await admin.pool.query(
    "update omm_wakes set lease_until=now()-interval '1 second' where space_id=$1",
    [target.spaceId],
  );
  const latest = await index.claim(target, true);
  await expect(index.finish(old, null)).rejects.toThrow(Lost);
  await index.finish(latest, null);
  await admin.pool.query("delete from omm_wakes where node=$1", [cfg.disk.node]);
  expect(await runner.rebuild()).toBeGreaterThanOrEqual(2);
  await runner.scanOnce();
  expect((await row()).dirty).toBe(false);
  expect((await a.call("reports/receipt-1")).status).toBe(200);
  expect(runner.stats()).toEqual({ active: 0, lanes: 0, foreground: 0, pending: 0, backlog: 0 });
}, 30000);

it("serializes the last available budget and retains an unknown result until reconciliation", async () => {
  const meter = usage(db, clock);
  const attempt = { owner: owner(alice), occurrence: "budget", operation: "send" };
  let calls = 0;
  const send = async () => {
    calls++;
    throw new Error("response lost");
  };
  await expect(meter.attempt(attempt, 6, 10, send)).rejects.toThrow("response lost");
  await expect(meter.attempt(attempt, 6, 10, send)).rejects.toThrow(Pending);
  await expect(meter.attempt({ ...attempt, operation: "next" }, 5, 10, send)).rejects.toThrow(
    Limit,
  );
  expect(calls).toBe(1);
  await meter.settle(attempt, 3);
  const attempts = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      meter.attempt({ ...attempt, operation: "final-" + i }, 7, 10, async () => ({
        value: "ok",
        actual: 7,
      })),
    ),
  );
  expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(attempts.filter((r) => r.status === "rejected" && r.reason instanceof Limit)).toHaveLength(
    7,
  );
});

it("rediscovers killed writers and keeps the original receipt when the process dies after delivery", async () => {
  const a = browser();
  await a.login(alice);
  await a.login(alice, true);
  const index = wakeIndex(db, cfg.disk.node, clock);
  const space = await index.locate(owner(alice));
  const server = createServer((req, res) => {
    const token = req.headers.authorization?.slice(7) ?? "";
    void (async () => {
      const r = verify(token);
      res.writeHead(r.status, { "content-type": "application/json" });
      res.end(await r.text());
    })();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error();
  const origin = "http://127.0.0.1:" + addr.port;
  async function kill(stage: Stage, key: string, delivery = false) {
    const processChild = fork(new URL("../fixtures/kill-host.ts", import.meta.url), [], {
      env,
      execArgv: ["--import", "tsx"],
    });
    const exit = once(processChild, "exit");
    processChild.send({ stage, time: now, origin, owner: owner(alice), key, delivery });
    try {
      expect(await exit).toEqual([null, "SIGKILL"]);
    } finally {
      if (processChild.exitCode === null && !processChild.signalCode) processChild.kill();
    }
    await admin.pool.query(
      "update omm_wakes set lease_until=now()-interval '1 second' where space_id=$1 and writer is not null",
      [space.id],
    );
    await runner.scanOnce();
  }
  try {
    for (const stage of [
      "claim",
      "open",
      "commit",
      "settled",
      "closing",
      "closed",
      "indexed",
    ] as const) {
      const occurrence = "fault-" + stage;
      await kill(stage, occurrence);
      const read = await a.call("reports/" + occurrence);
      expect(read.status, stage).toBe(["claim", "open"].includes(stage) ? 404 : 200);
      expect(
        (
          await a.post({
            action: "schedule",
            occurrence,
            dueAt: now + 10000,
            content: { kind: "receipt", body: "persisted" },
          })
        ).status,
      ).toBe(200);
    }
    now += 12000;
    const deliveredAt = now;
    await kill("settled", "fault-commit", true);
    now += 30000;
    await runner.scanOnce();
    for (const stage of ["claim", "open", "commit", "settled", "closing", "closed", "indexed"]) {
      expect(await (await a.call("reports/fault-" + stage)).json()).toMatchObject({
        body: "persisted",
        deliveredAt,
      });
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}, 60000);

it("fails closed on lost index writes or identity service and revokes only the affected sibling", async () => {
  const a = browser();
  await a.login(alice);
  await a.login(alice, true);
  enabled = ["news", "mail"];
  const dueAt = now + 60000;
  const plan = (id: string) => ({
    action: "schedule",
    occurrence: "source-" + id,
    dueAt,
    source: { appId: "instance-" + id, serviceId: id },
    content: { kind: "receipt", body: id },
  });
  await admin.pool.query("REVOKE UPDATE ON omm_wakes FROM " + role);
  try {
    expect((await a.post(plan("mail"))).status).toBe(503);
    expect((await a.call("reports/source-mail")).status).toBe(404);
  } finally {
    await admin.pool.query("GRANT UPDATE ON omm_wakes TO " + role);
  }
  for (const id of enabled) expect((await a.post(plan(id))).status).toBe(200);
  enabled = ["news"];
  now = dueAt + 100;
  unavailable = true;
  try {
    await runner.scanOnce();
  } finally {
    unavailable = false;
  }
  expect(await (await a.call("reports/source-news")).json()).toMatchObject({
    status: "ready",
    body: null,
  });
  now += 5000;
  await runner.scanOnce();
  expect(await (await a.call("reports/source-mail")).json()).toMatchObject({
    status: "cancelled",
    body: null,
    reason: "revoked",
  });
  expect(await (await a.call("reports/source-news")).json()).toMatchObject({
    status: "delivered",
    body: "news",
    deliveredAt: now,
  });
  enabled = [];
});

it("keeps a new request received while close is in flight and rejects a failed close as clean", async () => {
  const a = browser();
  await a.login(alice);
  await a.login(alice, true);
  const plan = (occurrence: string) => ({
    action: "schedule",
    occurrence,
    dueAt: now + 30000,
    content: { kind: "receipt", body: occurrence },
  });
  let second: Promise<Response> | undefined;
  const index = wakeIndex(db, cfg.disk.node, clock);
  const id = (await index.locate(owner(alice))).id;
  const inspect = async () =>
    (await admin.pool.query("select event_seq,dirty from omm_wakes where space_id=$1", [id]))
      .rows[0];
  observe = async (stage) => {
    if (stage !== "closing") return;
    observe = undefined;
    const before = (await inspect()).event_seq;
    second = a.post(plan("arrived"));
    for (let i = 0; i < 200; i++) {
      if ((await inspect()).event_seq > before) return;
      await delay(5);
    }
    throw new Error("event missing");
  };
  expect((await a.post(plan("original"))).status).toBe(200);
  expect((await second)?.status).toBe(200);
  observe = async (stage) => {
    if (stage === "closed") throw new Error("lost close acknowledgement");
  };
  try {
    expect((await a.post(plan("uncertain-close"))).status).toBe(503);
  } finally {
    observe = undefined;
  }
  expect((await inspect()).dirty).toBe(true);
  now += 31000;
  await runner.scanOnce();
  for (const name of ["arrived", "original", "uncertain-close"]) {
    expect(await (await a.call("reports/" + name)).json()).toMatchObject({
      body: name,
      deliveredAt: now,
    });
  }
});

it("does not take over an expired lease while the original SQLite writer remains alive", async () => {
  const a = browser();
  await a.login(alice);
  await a.login(alice, true);
  const index = wakeIndex(db, cfg.disk.node, clock);
  const space = await index.locate(owner(alice));
  const second = (await identity(ctx.db, cfg, send, clock, {})).host!;
  const cmd = {
    action: "schedule",
    occurrence: "lease-fence",
    dueAt: now + 10000,
    content: { kind: "receipt", body: "one owner" },
  };
  let attempts = 0;
  observe = async (stage) => {
    if (stage !== "commit") return;
    await admin.pool.query(
      "update omm_wakes set lease_until=now()-interval '1 second' where space_id=$1",
      [space.id],
    );
    attempts = await second.scanOnce();
  };
  try {
    expect((await a.post(cmd)).status).toBe(503);
    expect(attempts).toBe(1);
    const row = (
      await admin.pool.query("select dirty,fault from omm_wakes where space_id=$1", [space.id])
    ).rows[0];
    expect(row).toMatchObject({ dirty: true, fault: "unavailable" });
  } finally {
    observe = undefined;
    await second.close();
  }
  expect((await a.post(cmd)).status).toBe(200);
  now += 40000;
  await runner.scanOnce();
  expect(await (await a.call("reports/lease-fence")).json()).toMatchObject({
    body: "one owner",
    status: "delivered",
  });
});

it("a new offline grant cannot revive a stopped terminal's pending delivery", async () => {
  const a = browser();
  await a.login(alice);
  await a.login(alice, true);
  const dueAt = now + 15000;
  const plan = (occurrence: string) => ({
    action: "schedule",
    occurrence,
    dueAt,
    content: { kind: "receipt", body: occurrence },
  });
  expect((await a.post(plan("before-stop"))).status).toBe(200);
  expect((await a.call("auth/stop", "POST")).status).toBe(204);
  await a.login(alice, true);
  expect((await a.post(plan("after-stop"))).status).toBe(200);
  now = dueAt;
  await runner.scanOnce();
  expect(await (await a.call("reports/before-stop")).json()).toMatchObject({
    status: "cancelled",
    reason: "revoked",
    body: null,
    deliveredAt: null,
  });
  expect(await (await a.call("reports/after-stop")).json()).toMatchObject({
    status: "delivered",
    body: "after-stop",
    deliveredAt: dueAt,
  });
});

it("persists drafts without hosting, freezes the accepted revision and isolates the desk", async () => {
  // Log in at 20:00 Shanghai. The one-hour session must expire before the 22:00 check.
  const start = (Math.floor(now / 86400000) + 1) * 86400000 + 14 * 3600000;
  now = start - 2 * 3600000;
  const a = browser(),
    b = browser();
  await a.login(alice);
  expect((await a.call("auth/login", "POST")).status).toBe(409);
  await b.login(bob);
  await a.call("auth/stop", "POST");
  const id = "work-" + randomUUID();
  const draft = {
    action: "save",
    occurrence: id,
    version: 0,
    intent: "第一稿",
    timing: "soon",
    deadline: null,
    sourceId: null,
  };
  const read = { action: "read", occurrence: id };
  const save = (body: unknown) => a.post(body, "desk");
  expect((await save({ ...draft, owner: bob })).status).toBe(400);
  expect(await (await save(draft)).json()).toMatchObject({ version: 1 });
  expect(await (await save(draft)).json()).toMatchObject({ version: 1 });
  expect((await save({ ...draft, intent: "stale" })).status).toBe(409);
  expect(await (await save({ ...draft, version: 1, intent: "把钥匙带上" })).json()).toMatchObject({
    version: 2,
  });
  expect(await (await b.call("desk")).json()).toEqual({ items: [] });
  const submit = { action: "confirm", occurrence: id, version: 2 };
  expect((await a.post(submit)).status).toBe(409);
  await a.login(alice, true);
  expect((await a.post({ ...submit, version: 1 })).status).toBe(409);
  const replies = await Promise.all(Array.from({ length: 10 }, () => a.post(submit)));
  expect(new Set(replies.map((r) => r.status))).toEqual(new Set([200]));
  const target = now + 120000;
  expect((await save({ ...draft, version: 2 })).status).toBe(409);
  expect((await save(read)).status).toBe(409);
  now += 3000;
  expect((await a.post(submit)).status).toBe(200);
  const desk = async () => (await a.call("desk")).json();
  expect(await desk()).toMatchObject({
    items: [
      {
        intent: "把钥匙带上",
        version: 2,
        history: [{ intent: "第一稿" }],
        seen: false,
        report: { status: "ready", dueAt: target },
      },
    ],
  });
  now = target;
  expect(await (await a.call("reports/" + id)).json()).toMatchObject({ body: null });
  await runner.scanOnce();
  expect(await (await a.call("reports/" + id)).json()).toMatchObject({
    body: "把钥匙带上",
    deliveredAt: now,
  });
  expect((await save(read)).status).toBe(200);
  expect(await desk()).toMatchObject({ items: [{ seen: true, report: { status: "delivered" } }] });
  const follow = { ...draft, occurrence: "work-" + randomUUID(), sourceId: id };
  expect((await b.post(follow, "desk")).status).toBe(409);
  expect((await save(follow)).status).toBe(200);
  expect((await save({ ...follow, version: 1, intervalHours: 2 })).status).toBe(400);
  const deadline = start + 11 * 3600000;
  const night = { ...follow, version: 1, timing: "overnight", intervalHours: 2, deadline };
  expect(await (await save(night)).json()).toMatchObject({ version: 2 });
  expect((await a.post({ ...submit, occurrence: follow.occurrence })).status).toBe(200);
  const action = async (action: string) =>
    expect((await a.post({ action, occurrence: follow.occurrence })).status).toBe(200);
  await action("pause");
  for (let i = 11; i > 0; i -= 2) {
    now = deadline - i * 3600000;
    await runner.scanOnce();
    if (i === 11) {
      expect((await a.call("session")).status).toBe(401);
      await a.login(alice);
      await action("resume");
    }
  }
  now = deadline - 300000;
  await runner.scanOnce();
  now = deadline;
  await runner.scanOnce();
  await a.login(alice);
  await b.login(bob);
  expect(await (await a.call("reports/" + follow.occurrence)).json()).toMatchObject({
    status: "delivered",
    body: expect.stringContaining("计划 6 次，按时检查 5 次，暂停跳过 1 次，错过 0 次"),
    actions: [{ action: "pause" }, { action: "resume" }],
  });
  expect((await b.call("reports/" + id)).status).toBe(404);
}, 30000);

it("keeps streamed suggestions inert, guards referenced sources and requires review of the current plan", async () => {
  const a = browser(),
    b = browser();
  const input = { intent: "两分钟后提醒我带钥匙", replies: [], sourceId: null };
  expect((await a.call("usage")).status).toBe(401);
  expect((await a.post(input, "plans")).status).toBe(401);
  await a.login(alice);
  await a.login(alice, true);
  await b.login(bob);
  expect((await a.post({ ...input, apiKey: "forbidden" }, "plans")).status).toBe(400);
  const before = await (await a.call("desk")).json();
  const response = await a.post(input, "plans");
  expect(response.headers.get("content-type")).toContain("ndjson");
  expect(
    (await response.text())
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s) as unknown),
  ).toMatchObject([
    { event: "start" },
    { event: "preview", goal: "带钥匙" },
    {
      event: "complete",
      plan: { timing: "soon", outline: { goal: "带钥匙" } },
      usage: { input: 20, output: 12 },
    },
  ]);
  expect(await (await a.call("desk")).json()).toEqual(before);
  const occurrence = "work-" + randomUUID();
  const save = {
    action: "save",
    occurrence,
    intent: input.intent,
    version: 0,
    intervalHours: 1,
    timing: "soon",
    deadline: null,
    sourceId: null,
  };
  const outline = { goal: "带钥匙", kind: "note", focus: "", question: "", replies: [] };
  const cmd = { action: "confirm", occurrence, version: 1, reviewed: true };
  expect(
    (await a.post({ ...save, outline: { ...outline, kind: "research" } }, "desk")).status,
  ).toBe(200);
  expect((await a.post(cmd)).status).toBe(409);
  expect(
    (await a.post({ ...save, version: 1, outline: { ...outline, question: "带什么？" } }, "desk"))
      .status,
  ).toBe(200);
  expect((await a.post({ ...cmd, version: 2 })).status).toBe(409);
  expect((await a.post({ ...save, version: 2, outline }, "desk")).status).toBe(200);
  expect((await a.post({ action: "confirm", occurrence, version: 3 })).status).toBe(409);
  expect((await a.post({ ...cmd, version: 2 })).status).toBe(409);
  expect((await a.post({ ...cmd, version: 3 })).status).toBe(200);
  const ref = { ...input, intent: "接着上个成果继续", sourceId: occurrence };
  expect((await a.post(ref, "plans")).status).toBe(409);
  now += 120000;
  await runner.scanOnce();
  expect((await b.post(ref, "plans")).status).toBe(409);
  expect(modelInputs).toHaveLength(1);
  const done = await a.post(ref, "plans");
  expect(await done.text()).toContain('"complete"');
  expect(modelInputs[1]).toContain("带钥匙");
  expect(await (await a.call("usage")).json()).toMatchObject({
    calls: 2,
    input: 40,
    output: 24,
    used: 64,
    held: 0,
  });
  expect(modelInputs.join("")).not.toMatch(/mta_v1|mtr_v1|refresh_token|work-|OMM_SEAL_KEY/);
}, 30000);

it("discovers only on request, binds the owner and rechecks access on every private collection", async () => {
  const a = browser(),
    b = browser();
  enabled = ["news"];
  await a.login(alice);
  await a.login(alice, true);
  await b.login(bob);
  await b.login(bob, true);
  expect((await a.call("services")).status).toBe(200);
  expect(news.methods).toEqual([]);
  const target = { appId: "instance-news", serviceId: "news" };
  const discovery = await a.post(target, "services/readers");
  expect(discovery.status).toBe(200);
  const info = (await discovery.json()) as { stamp: string; tools: string[] };
  expect(info.tools).toEqual(["guanlan_news_recent"]);
  expect(news.methods).toEqual(["server/discover", "tools/list"]);
  const selection = { ...target, tool: info.tools[0], stamp: info.stamp, query: "" };
  const submit = async (user: ReturnType<typeof browser>, status: number) => {
    const occurrence = "work-" + randomUUID();
    const outline = {
      goal: "近期新闻",
      kind: "research",
      focus: "",
      replies: [],
      question: "",
      selection,
    };
    const draft = {
      action: "save",
      intent: "试收近期新闻",
      timing: "soon",
      deadline: null,
      intervalHours: 1,
      version: 0,
      occurrence,
      sourceId: null,
      outline,
    };
    expect((await user.post(draft, "desk")).status).toBe(200);
    const confirm = { occurrence, version: 1, action: "confirm", reviewed: true };
    expect((await user.post(confirm)).status).toBe(status);
    return occurrence;
  };
  await submit(b, 409);
  manifestRevision++;
  await submit(a, 409);
  manifestRevision--;
  const id = await submit(a, 200);
  expect(news.methods).toHaveLength(2);
  const tick = async (delta: number) => {
    now += delta;
    await runner.scanOnce();
  };
  await tick(3500);
  expect((await b.call("reports/" + id)).status).toBe(404);
  expect(await (await a.call("desk")).text()).not.toContain("private-news");
  news.update();
  await tick(60000);
  await tick(52000);
  await tick(5000);
  const result = await (await a.call("reports/" + id)).json();
  expect(result).toMatchObject({
    status: "delivered",
    checks: [
      { added: 1, updated: 0 },
      { added: 0, updated: 1 },
    ],
    findings: [
      { id: "private-news", change: "added" },
      { id: "private-news", change: "updated" },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(/Bearer|mta_v1|mtr_v1|credential/);
  expect(news.methods.filter((m) => m === "tools/call")).toHaveLength(2);
  const other = await submit(a, 200);
  await tick(3500);
  const count = news.methods.length;
  enabled = [];
  await tick(60000);
  const stopped = await (await a.call("reports/" + other)).json();
  expect(stopped).toMatchObject({ status: "cancelled", reason: "revoked" });
  expect(stopped).not.toHaveProperty("findings");
  expect(news.methods).toHaveLength(count);
}, 30000);

it("writes only the confirmed brief, charges its owner once and withholds it until delivery", async () => {
  const a = browser(),
    b = browser();
  enabled = ["news"];
  await a.login(alice);
  await a.login(alice, true);
  await b.login(bob);
  expect(await (await a.call("session")).json()).toMatchObject({ briefing: true, metered: true });
  const measure = async (user: ReturnType<typeof browser>) => {
    const response = await user.call("usage");
    expect(response.headers.get("cache-control")).toContain("no-store");
    return (await response.json()) as { used: number; calls: number };
  };
  const before = await measure(a),
    other = await measure(b);
  const target = { appId: "instance-news", serviceId: "news" };
  const reply = await a.post(target, "services/readers");
  const { stamp } = (await reply.json()) as { stamp: string };
  const occurrence = "work-" + randomUUID();
  const outline = {
    goal: "近期新闻",
    kind: "research",
    focus: "社区",
    question: "",
    replies: [],
    deliverable: "brief",
  };
  const change = {
    action: "save",
    occurrence,
    version: 0,
    intent: "整理社区消息",
    timing: "soon",
    deadline: null,
    intervalHours: 1,
    sourceId: null,
    outline,
  };
  expect((await a.post(change, "desk")).status).toBe(400);
  const selection = { ...target, tool: "guanlan_news_recent", stamp, query: "" };
  expect((await a.post({ ...change, outline: { ...outline, selection } }, "desk")).status).toBe(
    200,
  );
  const cmd = { occurrence, version: 1, action: "confirm", reviewed: true };
  const initial = modelInputs.length;
  expect((await a.post(cmd)).status).toBe(200);
  const advance = async (ms: number) => {
    now += ms;
    await runner.scanOnce();
  };
  await advance(3500);
  await advance(60000);
  expect(modelInputs).toHaveLength(initial);
  await advance(22000);
  const path = "reports/" + occurrence;
  expect(await (await a.call(path)).text()).not.toContain("隔离订阅发布了更新");
  expect(modelInputs.at(-1)).toContain("隔离订阅");
  expect(modelInputs.at(-1)).not.toMatch(
    /private-news|instance-news|https:|Bearer|mta_v1|mtr_v1|work-/,
  );
  await advance(35000);
  await runner.scanOnce();
  const report = await (await a.call(path)).json();
  expect(report).toMatchObject({
    status: "delivered",
    body: expect.stringContaining("隔离订阅发布了更新。 [1]"),
    synthesis: { status: "written", references: [1], input: 20, output: 12 },
  });
  expect((await b.call(path)).status).toBe(404);
  expect(modelInputs).toHaveLength(initial + 1);
  expect(await measure(a)).toMatchObject({
    used: before.used + 32,
    calls: before.calls + 1,
    held: 0,
  });
  expect(await measure(b)).toEqual(other);
  enabled = [];
}, 30000);

it("returns an actionable budget error without invoking the model or changing the desk", async () => {
  const capped = await identity(ctx.db, cfg, send, clock, { monthlyTokens: 0 }, undefined, model);
  try {
    const a = browser(createApp({ identity: capped }));
    await a.login(bob);
    const before = await (await a.call("desk")).json();
    const calls = modelInputs.length;
    const response = await a.post({ intent: "提醒我带钥匙", replies: [], sourceId: null }, "plans");
    expect(
      (await response.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown),
    ).toEqual([{ event: "start" }, { event: "error", code: "limit" }]);
    expect(modelInputs).toHaveLength(calls);
    expect(await (await a.call("usage")).json()).toMatchObject({ limit: 0, used: 0, held: 0 });
    expect(await (await a.call("desk")).json()).toEqual(before);
  } finally {
    await capped.host?.close();
  }
});

it("scopes encrypted model connections, meters probes once and fences a changed writer", async () => {
  const upstream = await modelFixture();
  const { baseUrl, apiKey, requests } = upstream;
  const bundle = await identity(ctx.db, cfg, send, clock, {}, undefined, undefined, [baseUrl]);
  try {
    const client = createApp({ identity: bundle });
    const a = browser(client),
      b = browser(client);
    const { owner: account } = await a.login(author);
    await b.login(neighbor);
    expect((await a.call("models", "POST", "https://foreign.example")).status).toBe(403);
    const id = randomUUID();
    const model = { id: upstream.model, context: 4096, output: 512, inputPrice: 1, outputPrice: 2 };
    const provider = { id, name: "loopback", baseUrl, models: [model] };
    const choice = { providerId: id, modelId: model.id };
    const body = {
      revision: 0,
      providers: [{ ...provider, apiKey }],
      roles: { default: choice, light: null, deep: null },
      routes: { plan: "default", brief: "default" },
      tokenLimit: 10000,
      moneyLimit: 100000,
      allowPlanning: true,
      allowBriefing: true,
    };
    const writes = await Promise.all([a.post(body, "models"), a.post(body, "models")]);
    expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
    const read = await a.call("models");
    expect(read.headers.get("cache-control")).toContain("no-store");
    const view = await read.json();
    expect(view).toMatchObject({ revision: 1, providers: [{ id, hasApiKey: true }] });
    expect(
      JSON.stringify([view, ...(await Promise.all(writes.map((r) => r.json())))]),
    ).not.toContain(apiKey);
    const encrypted = await admin.pool.query(
      "SELECT sealed FROM omm_model_settings WHERE owner=$1",
      [account],
    );
    expect(encrypted.rowCount).toBe(1);
    expect(JSON.stringify(encrypted.rows)).not.toContain(apiKey);
    expect(await (await b.call("models")).json()).toMatchObject({ revision: 0, providers: [] });
    expect((await b.post({ ...body, providers: [provider] }, "models")).status).toBe(400);
    const selection = { revision: 1, providerId: id };
    expect((await b.post(selection, "models/discover")).status).toBe(409);
    expect(requests).toEqual([]);
    expect(await (await a.post(selection, "models/discover")).json()).toEqual({
      models: [{ id: model.id, context: 4096 }],
    });
    const probe = { ...selection, ...choice, requestId: randomUUID() };
    expect(await (await a.post(probe, "models/probe")).json()).toMatchObject({
      ok: true,
      usage: { calls: 1, used: 31, held: 0, spent: 37 },
    });
    expect((await a.post(probe, "models/probe")).status).toBe(409);
    expect(await (await b.call("usage")).json()).toMatchObject({ calls: 0, spent: 0 });
    const center = bundle.center!;
    const binding = await center.bindBrief(account, 1);
    const budget = { ...body, revision: 1, moneyLimit: 0, providers: [provider] };
    expect((await a.post(budget, "models")).status).toBe(200);
    expect(await center.bindBrief(account, 2)).toBe(binding);
    expect(
      (await a.post({ ...probe, revision: 2, requestId: randomUUID() }, "models/probe")).status,
    ).toBe(429);
    const changed = { ...body, revision: 2, providers: [{ ...provider, apiKey: random() }] };
    expect((await a.post(changed, "models")).status).toBe(200);
    await expect(
      center.resolve(account, "old", { scene: "brief", binding }),
    ).rejects.toBeInstanceOf(Changed);
    const stale = await a.post(
      { intent: "明早写一份简报", sourceId: null, replies: [], modelRevision: 1 },
      "plans",
    );
    expect(await stale.text()).toContain('"event":"error"');
    expect(requests).toEqual(["/v1/models", "/v1/chat/completions"]);
  } finally {
    upstream.close();
    await bundle.host?.close();
  }
});

it("keeps chat private, charges each turn once and fences late replies without starting work", async () => {
  const sent: string[] = [];
  function barrier() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }
  const arrived = barrier();
  const resume = barrier();
  const upstream = await modelFixture(async (body) => {
    sent.push(body);
    if (body.includes("慢请求")) {
      arrived.resolve();
      await resume.promise;
    }
    if (body.includes("错误结构")) return '{"answer":"错","intent":"","action":"confirm"}';
    return JSON.stringify({ answer: "可以先看两条重点。", intent: "明早九点看开源消息" });
  });
  const bundle = await identity(ctx.db, cfg, send, clock, {}, undefined, undefined, [
    upstream.baseUrl,
  ]);
  try {
    const client = createApp({ identity: bundle });
    const a = browser(client),
      b = browser(client);
    const path = "models/chat";
    expect((await b.call(path)).status).toBe(401);
    await a.login(speaker);
    await b.login(neighbor);
    const id = randomUUID();
    const model = { id: upstream.model, context: 4096, output: 512, inputPrice: 1, outputPrice: 2 };
    const provider = { id, name: "本机", baseUrl: upstream.baseUrl, models: [model] };
    const policy = {
      revision: 0,
      roles: { default: { providerId: id, modelId: model.id }, light: null, deep: null },
      routes: { plan: "default", brief: "default" },
      tokenLimit: 30000,
      moneyLimit: 200000,
      allowPlanning: true,
      allowBriefing: false,
    };
    const profile = await a.post(
      { ...policy, providers: [{ ...provider, apiKey: upstream.apiKey }] },
      "models",
    );
    expect(await profile.json()).toMatchObject({ allowChat: false, routes: { chat: "default" } });
    const initial = {
      action: "send",
      requestId: randomUUID(),
      version: 0,
      revision: 1,
      message: "明早关注开源消息",
    };
    expect((await a.post(initial, path)).status).toBe(409);
    const enable = { ...policy, revision: 1, providers: [provider], allowChat: true };
    expect((await a.post(enable, "models")).status).toBe(200);
    const cmd = { ...initial, revision: 2 };
    expect((await b.post(cmd, path)).status).toBe(409);
    expect((await a.post({ ...cmd, history: ["forged"] }, path)).status).toBe(400);
    expect(sent).toHaveLength(0);
    const first = await a.post(cmd, path);
    expect(await first.json()).toMatchObject({
      version: 1,
      turns: [{ question: cmd.message, input: 25, output: 6, contextTurns: 0 }],
    });
    expect((await a.post(cmd, path)).status).toBe(409);
    expect((await a.post({ ...cmd, version: 1 }, path)).status).toBe(409);
    expect(sent).toHaveLength(1);
    expect(await (await b.call(path)).json()).toEqual({ version: 0, turns: [] });
    const next = (version: number, message: string, revision = 2) =>
      a.post({ ...cmd, version, revision, requestId: randomUUID(), message }, path);
    expect((await next(1, "改成九点")).status).toBe(200);
    expect(sent[1]).toContain(cmd.message);
    expect(sent[1]).toContain("可以先看两条重点");
    expect(sent.join("")).not.toContain(upstream.apiKey);
    expect(await (await a.call("desk")).json()).toEqual({ items: [] });
    expect((await a.post({ ...enable, revision: 2 }, "models")).status).toBe(200);
    expect((await next(2, "新的话题", 3)).status).toBe(200);
    expect(sent[2]).not.toContain(cmd.message);
    expect((await next(3, "错误结构", 3)).status).toBe(503);
    const late = next(3, "慢请求", 3);
    await arrived.promise;
    expect((await next(3, "同时请求", 3)).status).toBe(503);
    expect((await a.post({ action: "clear", version: 3 }, path)).status).toBe(200);
    resume.resolve();
    expect((await late).status).toBe(409);
    expect(await (await a.call(path)).json()).toEqual({ version: 4, turns: [] });
    expect(await (await a.call("usage")).json()).toMatchObject({
      calls: 5,
      held: 0,
      used: 155,
      spent: 185,
    });
    expect(await (await b.call("usage")).json()).toMatchObject({ calls: 0 });
    expect(sent).toHaveLength(5);
  } finally {
    resume.resolve();
    upstream.close();
    await bundle.host?.close();
  }
}, 15000);

it("applies private admission before provisioning, reading, rebuilding and waking", async () => {
  const admission = new Set([owner(alice)]);
  const limited = await identity(ctx.db, { ...cfg, admission }, send, clock, {});
  try {
    const client = createApp({ identity: limited });
    const outsider = randomUUID();
    await browser(client).login(outsider, false, true);
    expect([...active.values()].some((t) => t.subject === outsider)).toBe(false);
    expect(
      (await admin.pool.query("SELECT id FROM omm_spaces WHERE owner=$1", [owner(outsider)]))
        .rowCount,
    ).toBe(0);
    const a = browser(client),
      b = browser();
    await a.login(alice);
    const session = await (await a.call("session")).json();
    expect(session).toMatchObject({ privateHost: true });
    expect(session).not.toHaveProperty("isolatedHost");
    await expect(limited.host!.desk(owner(bob))).rejects.toThrow(Expired);
    await b.login(bob);
    await b.login(bob, true);
    await a.login(alice, true);
    const dueAt = now + 30000;
    const work = {
      action: "schedule",
      occurrence: "private-admission",
      dueAt,
      content: { kind: "receipt", body: "private" },
    };
    expect((await b.post(work)).status).toBe(200);
    expect((await a.post(work)).status).toBe(200);
    const index = wakeIndex(db, cfg.disk.node, clock, admission);
    now = dueAt;
    expect((await index.due(50)).map((t) => t.owner)).toEqual([owner(alice)]);
    await limited.host!.scanOnce();
    const result = async (user: ReturnType<typeof browser>) =>
      (await user.call("reports/" + work.occurrence)).json();
    expect(await result(a)).toMatchObject({ status: "delivered", body: "private" });
    expect(await result(b)).toMatchObject({ body: null });
    await admin.pool.query(
      "DELETE FROM omm_wakes WHERE space_id IN (SELECT id FROM omm_spaces WHERE owner=$1)",
      [owner(bob)],
    );
    await index.rebuild();
    expect(
      (
        await admin.pool.query(
          "SELECT w.space_id FROM omm_wakes w JOIN omm_spaces s ON w.space_id=s.id WHERE s.owner=$1",
          [owner(bob)],
        )
      ).rowCount,
    ).toBe(0);
    await wakeIndex(db, cfg.disk.node, clock).rebuild();
    await runner.scanOnce();
    expect(await result(b)).toMatchObject({ status: "delivered", body: "private" });
  } finally {
    await limited.host?.close();
  }
});
