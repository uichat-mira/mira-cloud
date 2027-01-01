import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { configuredIdentity } from "../src/identity/routes.js";
import { Changed, digest, random } from "../src/identity/platform.js";
import { privateSettings, runtimeDatabase } from "../src/identity/private.js";
import { publicMcp, publicTarget } from "../src/sources/public-mcp.js";

const env = {
  NODE_ENV: "production",
  OMM_HOST: "private",
  OMM_IDENTITY: "on",
  OMM_ORIGIN: "https://desk.example",
  MIRA_AUTH_ORIGIN: "https://issuer.example",
  MIRA_CLOUD_CLIENT: "mira-cloud:omm",
  MIRA_CLOUD_DEPLOYMENT: "desk-a",
  OMM_NODE: "private-one",
  OMM_VOLUME: randomUUID(),
  OMM_SPACE_ROOT: "/data",
  OMM_DB_PASSWORD_FILE: "/run/secrets/omm_db_password",
  MIRA_CLOUD_KEY_FILE: "/run/secrets/mira_cloud_key",
  OMM_SEAL_KEY_FILE: "/run/secrets/omm_seal_key",
  OMM_ADMISSION_FILE: "/run/secrets/omm_admission",
};
const owner = digest(random());
const password = digest(random());
function reader(list = owner) {
  return async (path: string) => {
    if (path === env.OMM_DB_PASSWORD_FILE) return password + "\n";
    if (path === env.OMM_ADMISSION_FILE) return list + "\n";
    return random() + "\n";
  };
}

it("starts private with a separate runtime role and explicit account admission", async () => {
  const db = await runtimeDatabase(env, reader());
  expect(db["DATABASE_URL"]).toBe("postgresql://omm_api:" + password + "@postgres:5432/mira_cloud");
  expect(env).not.toHaveProperty("DATABASE_URL");
  const { config, monthlyTokens } = await privateSettings(
    { ...env, OMM_MONTHLY_TOKENS: "0" },
    reader(),
  );
  expect(config.admission).toEqual(new Set([owner]));
  expect(monthlyTokens).toBe(0);
  expect(
    (await privateSettings({ ...env, OMM_REHEARSAL: "on" }, reader())).config.admission?.size,
  ).toBe(0);
  for (const v of ["", "*", owner + "\n" + owner, " " + owner]) {
    await expect(privateSettings(env, reader(v))).rejects.toThrow("Invalid private");
  }
  for (const bad of [
    { OMM_MONTHLY_TOKENS: "-1" },
    { OMM_ADMISSION_FILE: "/tmp/test" },
    { OMM_SEAL_KEY: random() },
    { OMM_PLAN_URL: "http://localhost:8080" },
  ])
    await expect(privateSettings({ ...env, ...bad }, reader())).rejects.toThrow("Invalid private");
  await expect(
    runtimeDatabase({ ...env, DATABASE_URL: "postgresql://admin" }, reader()),
  ).rejects.toThrow("Invalid private");
  await expect(runtimeDatabase(env, async () => "bad")).rejects.toThrow("Invalid private");
});

it("enables managed model connections only for the single admitted production account", async () => {
  const managed = { ...env, OMM_MODEL_ENDPOINTS: "https://provider.example/v1" };
  const pair = owner + "\n" + digest(random());
  expect((await privateSettings(managed, reader())).config.admission).toEqual(new Set([owner]));
  await expect(privateSettings(managed, reader(pair))).rejects.toThrow("Invalid private");
  await expect(privateSettings({ ...managed, OMM_REHEARSAL: "on" }, reader())).rejects.toThrow(
    "Invalid private",
  );
  expect((await privateSettings(env, reader(pair))).config.admission?.size).toBe(2);
});

it("keeps public mode off and rejects partial deployment switches", async () => {
  expect(await configuredIdentity(undefined, { NODE_ENV: "production" })).toBeUndefined();
  for (const vars of [
    { OMM_HOST: "off", OMM_IDENTITY: "on" },
    { OMM_HOST: "isolated", OMM_IDENTITY: "on" },
    { OMM_SERVER_MODEL: "model" },
    env,
  ])
    await expect(
      configuredIdentity(undefined, { NODE_ENV: "production", ...vars }),
    ).rejects.toThrow();
});

it("pins a public name once and rejects any local or mixed DNS response", async () => {
  const endpoint = "https://service.example/mcp";
  const dns = vi.fn(async () => ["8.8.8.8", "1.1.1.1"]);
  expect(await publicTarget(endpoint, dns)).toEqual({ url: new URL(endpoint), address: "8.8.8.8" });
  for (const v of [
    "http://service.example",
    "https://example",
    "https://user@service.example",
    "https://service.example:8080",
    "https://[::1]",
    "https://127.1",
    endpoint + "#x",
  ])
    await expect(publicTarget(v, dns)).rejects.toThrow(Changed);
  expect(dns).toHaveBeenCalledExactlyOnceWith("service.example");
  for (const ips of [
    [],
    ["127.0.0.1"],
    ["169.254.169.254"],
    ["::1"],
    ["8.8.8.8", "10.0.0.1"],
    ["192.168.1.1"],
    ["224.1.2.3"],
  ])
    await expect(publicTarget(endpoint, async () => ips)).rejects.toThrow(Changed);
  await expect(publicMcp(endpoint, { method: "GET" })).rejects.toThrow(Changed);
});
