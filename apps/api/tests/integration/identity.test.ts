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
  OMM_NODE: "test",
  OMM_VOLUME: randomUUID(),
};
const ctx = createDbContext(env)!;
let now = Date.now();
const clock = () => now;
const cfg = configuration(env);
const db = store(ctx.db, cfg);
const owner = (subject: string) => ownerOf({ issuer: "mira:cloud-auth", subject });
const accounts = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const;
const [alice, bob, carol, dave, ellen] = accounts;
const active = new Map<string, Tokens>();
const codes = new Map<string, Tokens>();
const refreshed = new Set<string>();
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
const send: typeof fetch = async (url, init) => {
  const headers = new Headers(init?.headers);
  if (headers.get("x-mira-cloud-key") !== env.MIRA_CLOUD_KEY) throw new Error("wrong client");
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
  const access = headers.get("authorization")?.slice(7) ?? "";
  if (String(url).endsWith("/session")) return verify(access);
  if (String(url).endsWith("/services")) return Response.json({ services: [], compatibility: [] });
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
let app: ReturnType<typeof createApp>;
const slots = new Set<string>();
beforeAll(async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "omm-t3-")));
  cfg.disk.directory = env.OMM_SPACE_ROOT = directory;
  await writeFile(join(directory, ".omm-volume"), cfg.disk.volume);
  await admin.pool.query("CREATE ROLE " + role + " NOLOGIN NOSUPERUSER NOBYPASSRLS");
  await admin.pool.query(
    "GRANT SELECT,INSERT,UPDATE,DELETE ON omm_spaces,omm_terminals,omm_browsers TO " + role,
  );
  app = createApp({ identity: await identity(ctx.db, cfg, send, clock) });
});
afterAll(async () => {
  await ctx.close();
  if (env.OMM_SPACE_ROOT !== "/") await rm(env.OMM_SPACE_ROOT, { recursive: true });
  await admin.pool.query("DELETE FROM omm_browsers WHERE slot=ANY($1)", [[...slots]]);
  for (const table of ["omm_terminals", "omm_spaces"])
    await admin.pool.query("DELETE FROM " + table + " WHERE owner=ANY($1)", [accounts.map(owner)]);
  await admin.pool.query("REVOKE ALL ON omm_spaces,omm_terminals,omm_browsers FROM " + role);
  await admin.pool.query("DROP ROLE " + role);
  await admin.close();
});
function browser() {
  let cookie = "",
    epoch = "";
  const call = (path: string, method = "GET", origin = cfg.origin) =>
    app.request("/api/v1/" + path, {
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
  return { login, call };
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
  // Only the fixture writes. The HTTP application has no execution endpoint.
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
