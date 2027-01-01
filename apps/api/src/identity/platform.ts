import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

const origin = z.url({ protocol: /^https$/ }).refine((v) => new URL(v).origin === v);
const name = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const client = z.string().regex(/^mira-cloud:[a-z0-9][a-z0-9.-]{0,95}$/);
const configSchema = z
  .object({
    OMM_ORIGIN: origin,
    MIRA_AUTH_ORIGIN: origin,
    MIRA_CLOUD_CLIENT: client,
    MIRA_CLOUD_DEPLOYMENT: name,
    MIRA_CLOUD_KEY: secret,
    OMM_SEAL_KEY: secret,
    OMM_SPACE_ROOT: z.string().startsWith("/"),
    OMM_NODE: name,
    OMM_VOLUME: z.uuid(),
  })
  .refine((v) => v.MIRA_CLOUD_KEY !== v.OMM_SEAL_KEY && v.OMM_ORIGIN !== v.MIRA_AUTH_ORIGIN);

export function configuration(env: NodeJS.ProcessEnv) {
  const result = configSchema.safeParse(env);
  if (!result.success) throw new Error("Invalid identity configuration");
  const v = result.data;
  return {
    origin: v.OMM_ORIGIN,
    auth: v.MIRA_AUTH_ORIGIN,
    client: v.MIRA_CLOUD_CLIENT,
    deployment: v.MIRA_CLOUD_DEPLOYMENT,
    key: v.MIRA_CLOUD_KEY,
    seal: Buffer.from(v.OMM_SEAL_KEY, "base64url"),
    disk: { directory: v.OMM_SPACE_ROOT, node: v.OMM_NODE, volume: v.OMM_VOLUME },
  };
}
export type Configuration = ReturnType<typeof configuration> & { admission?: ReadonlySet<string> };
export function requireAdmission(config: Configuration, owner: string) {
  if (config.admission && !config.admission.has(owner)) throw new Expired();
}
export const random = () => randomBytes(32).toString("base64url");
export const digest = (v: string) => createHash("sha256").update(v).digest("hex");
export const ownerOf = (v: { issuer: string; subject: string }) =>
  digest(JSON.stringify([v.issuer, v.subject]));
export class Expired extends Error {}
export class Unavailable extends Error {}
export class DeploymentRejected extends Unavailable {}
export class Changed extends Error {}
export class Reconnect extends Error {}

const identity = z
  .object({
    issuer: z.literal("mira:cloud-auth"),
    subject: z.string().min(1).max(256),
    audience: client,
    deploymentId: name,
    terminalId: z.uuid(),
    purpose: z.enum(["interactive", "offline"]),
    expiresAt: z.iso.datetime(),
  })
  .strict();
const access = identity.extend({
  access_token: z.string().regex(/^mta_v1\.[\w-]{43}$/),
  token_type: z.literal("Bearer"),
  expires_in: z.int().min(1).max(3600),
});
export const tokens = z.discriminatedUnion("purpose", [
  access.extend({ purpose: z.literal("interactive") }),
  access.extend({
    purpose: z.literal("offline"),
    scope: z.literal("offline_access"),
    refresh_token: z.string().regex(/^mtr_v1\.[\w-]{43}$/),
    refreshExpiresAt: z.iso.datetime(),
    refreshAbsoluteExpiresAt: z.iso.datetime(),
  }),
]);
export type Tokens = z.infer<typeof tokens>;
export const flow = z.object({
  purpose: identity.shape.purpose,
  verifier: secret,
  state: secret,
  deadline: z.number(),
  hostingEpoch: z.uuid().optional(),
});
export type Flow = z.infer<typeof flow>;

const url = z.url({ protocol: /^https$/ }).refine((v) => {
  const u = new URL(v);
  return !u.username && !u.password && !u.hash;
});
const binding = z.object({
  appId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,159}$/),
  serviceId: name,
  resource: url,
  revision: z.int().positive(),
});
const entry = binding.extend({ manifestRevision: z.int().positive() });
const service = entry.extend({
  projectId: name,
  appName: z.string().min(1),
  name: z.string().min(1),
  scopes: z.array(z.string()),
  type: name,
  protocol: z.object({ endpoint: url, name, version: z.string().min(1) }),
});
const compatibility = entry.extend({
  compatibilityRevision: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(["available", "unsupported"]),
  reason: z.enum(["unrestricted", "verified", "target_restricted", "unsupported_protocol"]),
  validUntil: z.iso.datetime().optional(),
});
const catalog = z.object({ services: z.array(service), compatibility: z.array(compatibility) });
const ticket = binding.extend({
  token: z.string().min(1),
  tokenType: z.literal("Bearer"),
  scopes: z.array(z.string()),
  expiresAt: z.iso.datetime(),
});
export type Service = z.infer<typeof service> & z.infer<typeof compatibility>;
function matches(a: z.infer<typeof binding>, b: z.infer<typeof binding>) {
  return (
    a.appId === b.appId &&
    a.serviceId === b.serviceId &&
    a.resource === b.resource &&
    a.revision === b.revision
  );
}
export function parseCatalog(raw: unknown): Service[] {
  const data = catalog.parse(raw);
  const key = (s: z.infer<typeof binding>) => JSON.stringify([s.appId, s.serviceId]);
  const rows = new Map(data.compatibility.map((c) => [key(c), c]));
  if (rows.size !== data.compatibility.length || rows.size !== data.services.length)
    throw new Changed();
  return data.services.map((s) => {
    const c = rows.get(key(s));
    if (!c || !matches(s, c) || s.manifestRevision !== c.manifestRevision) throw new Changed();
    rows.delete(key(s));
    return { ...s, ...c };
  });
}

// No products, accounts, devices or service allowlists in the protocol adapter.
export function platform(config: Configuration, send: typeof fetch = fetch, now = Date.now) {
  const callback = config.origin + "/api/v1/auth/callback";
  async function request(
    path: string,
    body?: Record<string, unknown>,
    auth?: Tokens,
  ): Promise<unknown> {
    const headers: Record<string, string> = { "x-mira-cloud-key": config.key };
    if (auth) {
      headers["x-mira-cloud-client"] = config.client;
      headers["authorization"] = "Bearer " + auth.access_token;
    }
    const response = await send(config.auth + "/v1/" + path, {
      redirect: "error",
      headers,
      signal: AbortSignal.timeout(6000),
      ...(body
        ? {
            method: "POST",
            body: JSON.stringify(body),
            headers: { ...headers, "content-type": "application/json" },
          }
        : {}),
    });
    if (!response.ok) {
      if (response.status === 401) {
        const denied = z.object({
          error: z.object({ code: z.literal("OAUTH_UNAUTHORIZED_CLIENT") }),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (denied.safeParse(payload).success) throw new DeploymentRejected();
        throw new Expired();
      }
      await response.body?.cancel();
      if (path === "oauth/token" && response.status === 400) throw new Expired();
      if ([403, 404, 409].includes(response.status)) throw new Changed();
      throw new Unavailable();
    }
    if (path === "oauth/revoke") {
      await response.body?.cancel();
      return;
    }
    return response.json();
  }

  async function issue(body: Record<string, unknown>, purpose: Flow["purpose"]) {
    const t = tokens.parse(await request("oauth/token", { ...body, client_id: config.client }));
    if (
      t.purpose !== purpose ||
      t.audience !== config.client ||
      t.deploymentId !== config.deployment ||
      Date.parse(t.expiresAt) <= now() ||
      Date.parse(t.expiresAt) > now() + 3610000
    )
      throw new Expired();
    return t;
  }
  return {
    authorize(f: Flow) {
      const params = new URLSearchParams({
        response_type: "code",
        client_id: config.client,
        redirect_uri: callback,
        state: f.state,
        code_challenge: createHash("sha256").update(f.verifier).digest("base64url"),
        code_challenge_method: "S256",
      });
      if (f.purpose === "offline") params.set("scope", "offline_access");
      return config.auth + "/v1/oauth/authorize?" + params.toString();
    },
    exchange: (code: string, f: Flow) =>
      issue(
        {
          grant_type: "authorization_code",
          code,
          code_verifier: f.verifier,
          redirect_uri: callback,
        },
        f.purpose,
      ),
    rotate: (refresh_token: string) =>
      issue({ grant_type: "refresh_token", refresh_token }, "offline"),
    async verify(t: Tokens) {
      if (Date.parse(t.expiresAt) <= now()) throw new Expired();
      const v = identity.parse(await request("cloud-terminal/session", undefined, t));
      if (
        v.subject !== t.subject ||
        v.audience !== config.client ||
        v.deploymentId !== config.deployment ||
        v.terminalId !== t.terminalId ||
        v.purpose !== t.purpose ||
        v.expiresAt !== t.expiresAt ||
        Date.parse(v.expiresAt) <= now()
      )
        throw new Expired();
    },
    revoke: (t: Tokens) =>
      request("oauth/revoke", {
        client_id: config.client,
        token: t.purpose === "offline" ? t.refresh_token : t.access_token,
      }),
    list: async (t: Tokens) => parseCatalog(await request("cloud-terminal/services", undefined, t)),
    async credential(t: Tokens, s: Service) {
      if (
        s.status !== "available" ||
        !["unrestricted", "verified"].includes(s.reason) ||
        s.type !== "mcp" ||
        s.protocol.name !== "mcp" ||
        s.protocol.version !== "2026-07-28" ||
        new URL(s.protocol.endpoint).origin !== new URL(s.resource).origin ||
        (s.validUntil && Date.parse(s.validUntil) <= now())
      )
        throw new Changed();
      const path = [
        "cloud-terminal/services",
        encodeURIComponent(s.appId),
        encodeURIComponent(s.serviceId),
        "credential",
      ].join("/");
      const r = ticket.parse(
        await request(
          path,
          {
            resource: s.resource,
            expectedRevision: s.revision,
            expectedCompatibilityRevision: s.compatibilityRevision,
          },
          t,
        ),
      );
      if (
        !matches(s, r) ||
        Date.parse(r.expiresAt) <= now() ||
        r.scopes.some((scope) => !s.scopes.includes(scope))
      )
        throw new Changed();
      return r;
    },
  };
}
export type Platform = ReturnType<typeof platform>;
