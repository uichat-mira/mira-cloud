import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import * as schema from "../src/db/schema.js";
import { random } from "../src/identity/platform.js";
import { identity, routes } from "../src/identity/routes.js";

// No storage or external authorization is needed to exercise the request boundary.
vi.mock("../src/identity/store.js", () => ({ store: () => ({ ready() {} }) }));

async function fixture(admitted: boolean) {
  let time = 100;
  const origin = "https://desk.example";
  const provider = await identity(
    drizzle.mock({ schema }),
    {
      origin,
      auth: "https://auth.example",
      client: "mira-cloud:omm",
      deployment: "desk-a",
      seal: Buffer.alloc(32),
      key: random(),
      disk: { directory: "/data", node: "desk-a", volume: randomUUID() },
      ...(admitted ? { admission: new Set([random()]) } : {}),
    },
    fetch,
    () => time,
  );
  const cookie = random();
  const code = "mca_v1." + random().slice(0, 22) + "." + random();
  const begin = vi.spyOn(provider.sessions, "begin").mockResolvedValue({ cookie, url: origin });
  const finish = vi.spyOn(provider.sessions, "finish").mockResolvedValue(undefined);
  const app = new Hono().route("/api/v1", routes(provider));
  return {
    begin,
    finish,
    advance(ms: number) {
      time += ms;
    },
    login(client = 1, source = origin) {
      return app.request("/api/v1/auth/login", {
        method: "POST",
        headers: { origin: source, "x-omm-request": "1", "x-forwarded-for": "192.0.2." + client },
      });
    },
    callback(withCookie = true) {
      return app.request("/api/v1/auth/callback?state=" + random() + "&code=" + code, {
        headers: withCookie ? { cookie: "__Host-omm=" + cookie } : {},
      });
    },
  };
}

it("limits new slots before persistence, across forwarded addresses and rolling boundaries", async () => {
  const f = await fixture(true);
  expect((await f.login(1, "https://other.example")).status).toBe(403);
  expect((await f.login()).status).toBe(200);
  f.advance(1000);
  const burst = await Promise.all(Array.from({ length: 60 }, (_, i) => f.login(i + 2)));
  expect(burst.filter((r) => r.status === 200)).toHaveLength(59);
  const blocked = burst.find((r) => r.status === 429)!;
  expect(blocked.headers.get("retry-after")).toBe("59");
  expect(blocked.headers.get("cache-control")).toContain("no-store");
  expect(blocked.headers.has("set-cookie")).toBe(false);
  expect(await blocked.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  expect(f.begin).toHaveBeenCalledTimes(60);
  await f.callback();
  expect(f.finish).toHaveBeenCalledOnce();
  f.advance(58_999);
  expect((await f.login()).headers.get("retry-after")).toBe("1");
  f.advance(1);
  expect((await f.login()).status).toBe(200);
  expect((await f.login()).status).toBe(429);
  expect(f.begin).toHaveBeenCalledTimes(61);
});

it("refuses excess callbacks before consuming a flow and drops the query on redirect", async () => {
  const f = await fixture(true);
  expect((await f.callback(false)).headers.get("location")).toBe("/account?result=failed");
  expect(f.finish).not.toHaveBeenCalled();
  await Promise.all(Array.from({ length: 120 }, () => f.callback()));
  const denied = await f.callback();
  expect(denied.status).toBe(303);
  expect(denied.headers.get("location")).toBe("/account?result=failed");
  expect(denied.headers.get("retry-after")).toBe("60");
  expect(f.finish).toHaveBeenCalledTimes(120);
  expect((await f.login()).status).toBe(200);
  f.advance(60_000);
  expect((await f.callback()).headers.get("location")).toBe("/account?result=ok");
});

it("keeps the existing local identity mode independent of private admission limits", async () => {
  const f = await fixture(false);
  await Promise.all(Array.from({ length: 61 }, () => f.login()));
  expect(f.begin).toHaveBeenCalledTimes(61);
});
