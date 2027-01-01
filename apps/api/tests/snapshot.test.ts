import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile, symlink, rm, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { snapshot } from "../src/host/snapshot.js";
import { random, digest } from "../src/identity/platform.js";

it("serves a pinned generation only to its receiver, without disclosing other files", async () => {
  const root = await mkdtemp(join(tmpdir(), "omm-pull-"));
  try {
    const key = random(),
      env = { NODE_ENV: "production", OMM_HOST: "private", OMM_PULL_SHA256: digest(key) };
    expect(snapshot({})).toBeUndefined();
    expect(() => snapshot({ ...env, OMM_HOST: "off" })).toThrow();
    const app = createApp({ snapshot: snapshot(env, root) });
    const read = (token = key) =>
      app.request("/api/v1/ops/snapshot", { headers: { authorization: "Bearer " + token } });
    const tar = join(root, "latest.tar");
    expect((await read()).status).toBe(404);
    const bytes = randomBytes(3072);
    await writeFile(tar, bytes, { mode: 0o400 });
    expect((await read(random())).status).toBe(404);
    const result = await read();
    expect(result.status).toBe(200);
    expect(result.headers.get("x-omm-sha256")).toBe(
      (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex"),
    );
    await rename(tar, tar + ".prev");
    await symlink(tar + ".prev", tar);
    expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes);
    await expect.poll(async () => (await read()).status).toBe(404);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
