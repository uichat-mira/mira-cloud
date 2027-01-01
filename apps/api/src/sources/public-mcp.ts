import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIPv4, isIP } from "node:net";
import { Readable } from "node:stream";
import type { McpFetch } from "@earendil-works/pi-mcp";
import { Changed, Unavailable } from "../identity/platform.js";

// Cloud Auth selects the service. This transport restricts the network path,
// regardless of service identity. V1 uses public DNS names over IPv4 HTTPS.
const blocked = new BlockList();
for (const [base, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(base, prefix);

const resolve = async (host: string) =>
  (await lookup(host, { family: 4, all: true })).map((r) => r.address);
export async function publicTarget(endpoint: string | URL, addresses = resolve) {
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    !url.hostname.includes(".") ||
    isIP(url.hostname) ||
    url.hostname.includes(":")
  )
    throw new Changed();
  const ips = await addresses(url.hostname);
  if (!ips[0] || ips.some((ip) => !isIPv4(ip) || blocked.check(ip))) throw new Changed();
  return { url, address: ips[0] };
}

export const publicMcp: McpFetch = async (endpoint, init) => {
  if (
    init?.method !== "POST" ||
    init.redirect !== "error" ||
    typeof init.body !== "string" ||
    !init.signal
  )
    throw new Changed();
  const { signal, body } = init;
  signal.throwIfAborted();
  const { url, address } = await publicTarget(endpoint);
  signal.throwIfAborted();
  const headers = new Headers(init.headers);
  headers.set("host", url.hostname);
  // Connect to the checked address with the original TLS identity. No second
  // lookup, redirects, cookie jar, proxy environment or pooled cross-user socket.
  return new Promise<Response>((accept, reject) => {
    const call = request(
      {
        hostname: address,
        servername: url.hostname,
        port: 443,
        method: "POST",
        path: url.pathname + url.search,
        headers: Object.fromEntries(headers),
        signal,
        agent: false,
        rejectUnauthorized: true,
      },
      (response) => {
        const code = response.statusCode ?? 0;
        if (![200, 202, 401, 403].includes(code)) {
          response.destroy();
          reject(new Unavailable());
          return;
        }
        const incoming = new Headers();
        for (const name of ["content-type", "mcp-protocol-version", "mcp-session-id"]) {
          const value = response.headers[name];
          if (typeof value === "string") incoming.set(name, value);
        }
        accept(new Response(Readable.toWeb(response), { status: code, headers: incoming }));
      },
    );
    call.on("error", () => reject(new Unavailable()));
    call.end(body);
  });
};
