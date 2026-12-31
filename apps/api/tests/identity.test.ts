import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  Changed,
  configuration,
  digest,
  parseCatalog,
  platform,
  random,
  type Tokens,
} from "../src/identity/platform.js";
import { configuredIdentity } from "../src/identity/routes.js";

const env = {
  OMM_ORIGIN: "https://web.example",
  MIRA_AUTH_ORIGIN: "https://auth.example",
  MIRA_CLOUD_CLIENT: "mira-cloud:client",
  MIRA_CLOUD_DEPLOYMENT: "cloud-one",
  MIRA_CLOUD_KEY: random(),
  OMM_SEAL_KEY: random(),
  OMM_SPACE_ROOT: "/spaces",
  OMM_NODE: "local",
  OMM_VOLUME: randomUUID(),
};
const cfg = configuration(env);
const base = {
  issuer: "mira:cloud-auth",
  subject: randomUUID(),
  audience: cfg.client,
  deploymentId: cfg.deployment,
  terminalId: randomUUID(),
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  purpose: "interactive",
} as const;
const session: Tokens = {
  ...base,
  token_type: "Bearer",
  access_token: "mta_v1." + random(),
  expires_in: 3600,
};
const key = {
  appId: "app-tester",
  serviceId: "reader",
  resource: "https://read.example/mcp",
  revision: 3,
  manifestRevision: 7,
};
const entry = {
  ...key,
  appName: "New app",
  name: "Reader",
  type: "mcp",
  projectId: "reader",
  scopes: ["read"],
  protocol: { name: "mcp", version: "2026-07-28", endpoint: key.resource },
};
const status = {
  ...key,
  compatibilityRevision: digest(random()),
  status: "available",
  reason: "unrestricted",
};
it("keeps identity disabled by default and rejects ambiguous deployment configuration", async () => {
  expect(await configuredIdentity(undefined, {})).toBeUndefined();
  expect(await (await createApp().request("/api/v1/session")).json()).toEqual({ enabled: false });
  expect(() => configuration({ ...env, OMM_SEAL_KEY: env.MIRA_CLOUD_KEY })).toThrow();
  expect(() => configuration({ ...env, MIRA_AUTH_ORIGIN: "http://auth.example" })).toThrow();
  await expect(configuredIdentity(undefined, { OMM_IDENTITY: "on" })).rejects.toThrow();
});
it.each([
  { issuer: "other" },
  { subject: "other" },
  { audience: "mira-cloud:other" },
  { deploymentId: "other" },
  { terminalId: randomUUID() },
  { purpose: "offline" },
  { expiresAt: new Date(0).toISOString() },
])("rejects a mismatched online identity %s", async (change) => {
  const api = platform(cfg, async () => Response.json({ ...base, ...change }));
  await expect(api.verify(session)).rejects.toThrow();
});
it("matches catalog by exact instance and revision, never by name or endpoint", () => {
  const peer = { appId: "app-tester-b" };
  const rows = parseCatalog({
    services: [entry, { ...entry, ...peer }],
    compatibility: [{ ...status, ...peer }, status],
  });
  expect(rows.map((s) => s.appId)).toEqual([key.appId, peer.appId]);
  for (const change of [
    peer,
    { manifestRevision: 8 },
    { revision: 4 },
    { resource: key.resource + "/other" },
  ]) {
    expect(() =>
      parseCatalog({ services: [entry], compatibility: [{ ...status, ...change }] }),
    ).toThrow(Changed);
  }
  expect(() => parseCatalog({ services: [entry, entry], compatibility: [status, status] })).toThrow(
    Changed,
  );
});
it("refuses an incompatible declaration before requesting a ticket and checks returned binding and scopes", async () => {
  const s = parseCatalog({ services: [entry], compatibility: [status] })[0]!;
  const send = vi.fn(async () =>
    Response.json({
      ...key,
      token: random(),
      tokenType: "Bearer",
      scopes: ["read", "write"],
      expiresAt: base.expiresAt,
    }),
  );
  const api = platform(cfg, send);
  await expect(api.credential(session, { ...s, status: "unsupported" })).rejects.toThrow(Changed);
  await expect(
    api.credential(session, {
      ...s,
      protocol: { ...s.protocol, endpoint: "https://other.example/mcp" },
    }),
  ).rejects.toThrow(Changed);
  expect(send).not.toHaveBeenCalled();
  await expect(api.credential(session, s)).rejects.toThrow(Changed);
  send.mockImplementationOnce(async () =>
    Response.json({
      ...key,
      resource: key.resource + "/other",
      token: random(),
      tokenType: "Bearer",
      scopes: ["read"],
      expiresAt: base.expiresAt,
    }),
  );
  await expect(api.credential(session, s)).rejects.toThrow(Changed);
});
