import { request as http } from "node:http";
import { request as https } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { publicTarget } from "../sources/public-mcp.js";
import { ModelUnavailable } from "./contract.js";

// The operator selects network destinations. Users can only choose among those
// exact endpoints. A private deployment cannot opt into the isolated listener.
export function modelEndpoints(env: NodeJS.ProcessEnv) {
  const value = env["OMM_MODEL_ENDPOINTS"];
  if (value === undefined) return;
  const local = env["OMM_HOST"] === "isolated" && env["NODE_ENV"] !== "production";
  const cloud = env["OMM_HOST"] === "private" && env["NODE_ENV"] === "production";
  const invalid = () => new Error("Invalid model endpoints");
  if (
    (!local && !cloud) ||
    env["OMM_IDENTITY"] !== "on" ||
    env["OMM_PLAN_MODEL"] !== undefined ||
    env["OMM_PLAN_URL"] !== undefined ||
    Object.keys(env).some((k) => k.startsWith("OMM_SERVER_MODEL"))
  )
    throw invalid();
  const endpoints = value.split(",");
  if (endpoints.length > 16 || new Set(endpoints).size !== endpoints.length) throw invalid();
  for (const base of endpoints) {
    if (base.length > 256 || !URL.canParse(base)) throw invalid();
    const u = new URL(base);
    if (
      u.href !== base ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.href !== u.origin + u.pathname ||
      !/^(?:\/[a-zA-Z0-9_-]+)*\/v1$/.test(u.pathname)
    )
      throw invalid();
    if (local) {
      if (u.protocol !== "http:" || u.hostname !== "127.0.0.1" || Number(u.port) < 1024)
        throw invalid();
    } else if (
      u.protocol !== "https:" ||
      u.port ||
      isIP(u.hostname) ||
      !u.hostname.includes(".") ||
      !/^[a-z0-9.-]+[a-z0-9]$/.test(u.hostname) ||
      u.origin === env["OMM_ORIGIN"] ||
      u.origin === env["MIRA_AUTH_ORIGIN"]
    )
      throw invalid();
  }
  return endpoints;
}

// Rebuild headers and pin the connection. The OpenAI SDK's ambient environment
// (proxy, organisation, project, cookies, custom headers) does not participate.
export function directModel(
  baseUrl: string,
  key: string,
  endpoints: readonly string[],
  beforeSend: () => Promise<void>,
): typeof fetch {
  if (!endpoints.includes(baseUrl)) throw new ModelUnavailable();
  return async (input, init) => {
    const target = input instanceof Request ? input.url : input.toString();
    const method = init?.method?.toUpperCase();
    const body = init?.body;
    const signal = init?.signal;
    const catalog = method === "GET" && target === baseUrl + "/models" && body == null;
    const completion =
      method === "POST" &&
      target === baseUrl + "/chat/completions" &&
      typeof body === "string" &&
      Buffer.byteLength(body) <= 128 * 1024;
    if ((!catalog && !completion) || !signal || init?.redirect !== "error")
      throw new ModelUnavailable();
    signal.throwIfAborted();
    const url = new URL(target);
    const remote = url.protocol === "https:";
    const address = remote ? (await publicTarget(url)).address : "127.0.0.1";
    await beforeSend();
    signal.throwIfAborted();
    return new Promise<Response>((resolve, reject) => {
      const request = remote ? https : http;
      const call = request(
        {
          hostname: address,
          port: remote ? 443 : Number(url.port),
          method,
          path: url.pathname,
          servername: url.hostname,
          agent: false,
          rejectUnauthorized: true,
          signal,
          headers: {
            host: url.host,
            authorization: "Bearer " + key,
            "accept-encoding": "identity",
            ...(catalog
              ? { accept: "application/json" }
              : { "content-type": "application/json", accept: "text/event-stream" }),
          },
        },
        (res) => {
          if (
            res.statusCode !== 200 ||
            (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity")
          ) {
            res.destroy();
            reject(new ModelUnavailable());
            return;
          }
          resolve(
            new Response(Readable.toWeb(res), {
              headers: { "content-type": res.headers["content-type"] ?? "" },
            }),
          );
        },
      );
      call.on("error", () => reject(new ModelUnavailable()));
      call.end(typeof body === "string" ? body : undefined);
    });
  };
}
