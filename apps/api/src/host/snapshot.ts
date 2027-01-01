import { createHash, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { join } from "node:path";

const hidden = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
export type Snapshot = (authorization?: string) => Promise<Response>;

// The receiver can only read a single atomically published, encrypted generation.
// No query parameter selects a path. There is no archive/decryption key here.
export function snapshot(env: NodeJS.ProcessEnv, root = "/run/omm-outgoing"): Snapshot | undefined {
  const expected = env["OMM_PULL_SHA256"];
  if (expected === undefined) return;
  if (
    env["OMM_HOST"] !== "private" ||
    env["NODE_ENV"] !== "production" ||
    !/^[a-f0-9]{64}$/.test(expected)
  )
    throw new Error("Invalid snapshot configuration");
  const hash = Buffer.from(expected, "hex");
  let busy = false;
  return async (authorization) => {
    if (
      !authorization ||
      !/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization) ||
      !timingSafeEqual(hash, createHash("sha256").update(authorization.slice(7)).digest())
    )
      return hidden();
    if (busy) return new Response(null, { status: 503 });
    busy = true;
    const file = await open(
      join(root, "latest.tar"),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch(() => null);
    if (!file) {
      busy = false;
      return hidden();
    }
    let streaming = false;
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        (info.mode & 0o077) !== 0 ||
        info.size < 1024 ||
        info.size > 512 * 1024 * 1024
      )
        return hidden();
      const sha = createHash("sha256");
      for await (const chunk of file.createReadStream({ autoClose: false })) sha.update(chunk);
      const stream = file.createReadStream({ start: 0, signal: AbortSignal.timeout(120000) });
      stream.once("close", () => {
        busy = false;
      });
      const response = new Response(Readable.toWeb(stream), {
        headers: {
          "cache-control": "private, no-store",
          "content-type": "application/x-tar",
          "content-length": String(info.size),
          "x-omm-sha256": sha.digest("hex"),
          "x-content-type-options": "nosniff",
        },
      });
      streaming = true;
      return response;
    } finally {
      if (!streaming) {
        busy = false;
        await file.close();
      }
    }
  };
}
