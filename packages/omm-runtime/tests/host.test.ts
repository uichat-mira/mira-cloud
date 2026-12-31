import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rename, writeFile, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openWriter, ensureSpace, viewReport, Conflict, type Plan } from "../src/index.ts";

async function fixture(t: TestContext, readers?: Parameters<typeof openWriter>[4]) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "host04-")));
  t.after(() => rm(directory, { recursive: true }));
  const v = { directory, volume: randomUUID(), node: "local" };
  await writeFile(join(directory, ".omm-volume"), v.volume);
  const s = { ...v, id: randomUUID(), marker: randomUUID(), active: false };
  await ensureSpace(v, s);
  s.active = true;
  const hour = 3600000,
    dueAt = 12 * hour;
  const plan: Plan = {
    occurrence: "a",
    dueAt,
    grantId: randomUUID(),
    source: null,
    content: { kind: "overnight" },
  };
  let now = 0;
  const denied = new Set<string>();
  async function run(
    at: number,
    command?: (w: Awaited<ReturnType<typeof openWriter>>) => Promise<void>,
  ) {
    now = at;
    const w = await openWriter(
      v,
      s,
      async (p) => (denied.has(p.occurrence) ? "revoked" : "allow"),
      () => now,
      readers,
    );
    try {
      await command?.(w);
      return await w.drain();
    } finally {
      await w.close();
    }
  }
  return { plan, denied, run, dueAt, hour, read: (id = "a") => viewReport(v, s, id), v, s };
}
test("Pi owns all eleven checks, draft, delivery and stable receipt", async (t) => {
  const { plan, run, read, dueAt, hour, v, s } = await fixture(t);
  let next = await run(0, async (w) => {
    await assert.rejects(openWriter(v, s, async () => "allow"));
    const id = await w.submit(plan, "one");
    assert.equal(await w.submit(plan, "one"), id);
    await assert.rejects(w.submit(plan, "conflict"), Conflict);
  });
  for (let i = 1; i <= 11; i++) {
    assert.equal(next, i * hour);
    next = await run(i * hour);
  }
  assert.equal(next, dueAt - 300000);
  assert.equal(await run(next), dueAt);
  const before = await read();
  assert.equal(before?.body, null);
  assert.equal(before?.checks?.length, 11);
  assert.equal(await run(dueAt + 600000), null);
  const delivered = await read();
  assert.match(delivered?.body ?? "", /11\/11/);
  assert.equal(delivered?.deliveredAt, dueAt + 600000);
  await run(dueAt + 900000);
  assert.deepEqual(await read(), delivered);
});
test("missed checks, pause, cancellation and revoked siblings are independent", async (t) => {
  const { plan, run, read, dueAt, hour, denied } = await fixture(t);
  await run(0, async (w) => {
    for (const occurrence of ["a", "b", "c", "d"])
      await w.submit({ ...plan, occurrence }, occurrence);
    await w.control("b", "pause");
    await w.control("c", "end");
  });
  denied.add("d");
  await run(hour * 3);
  assert.deepEqual(
    (await read())?.checks?.map((c) => c.result),
    ["missed", "missed", "checked"],
  );
  assert.equal((await read("b"))?.checks?.[2]?.result, "paused");
  assert.equal((await read("c"))?.reason, "ended");
  assert.equal((await read("d"))?.reason, "revoked");
  await run(dueAt + 600000);
  assert.equal((await read())?.status, "missing");
  assert.equal((await read("b"))?.status, "missing");
});

test("a writer cannot create a replacement or run a foreign database during recovery", async (t) => {
  const { plan, run, read, dueAt, v, s } = await fixture(t);
  await run(0, async (w) => {
    await w.submit({ ...plan, content: { kind: "receipt", body: "owner" } }, "a");
  });
  const file = join(v.directory, `space-${s.id}.sqlite`);
  const other = { ...s, id: randomUUID(), marker: randomUUID(), active: false };
  await ensureSpace(v, other);
  const foreign = join(v.directory, `space-${other.id}.sqlite`);
  await rename(file, file + ".held");
  await assert.rejects(run(dueAt));
  await assert.rejects(access(file), { code: "ENOENT" });
  await rename(foreign, file);
  await assert.rejects(run(dueAt));
  await rename(file, foreign);
  await rename(file + ".held", file);
  await rm(join(v.directory, ".omm-volume"));
  await assert.rejects(run(dueAt));
  await writeFile(join(v.directory, ".omm-volume"), v.volume);
  assert.equal((await read())?.body, null);
  await run(dueAt + 600000);
  assert.equal((await read())?.body, "owner");
  assert.equal((await read())?.deliveredAt, dueAt + 600000);
});

test("collection resumes by slot, shows gaps, caps history and never reads while paused", async (t) => {
  let reads = 0;
  const source = {
    appId: "instance-example",
    serviceId: "news",
    resource: "https://example.org/mcp",
    revision: 1,
    compatibilityRevision: "version",
  };
  const { plan, run, read, hour, dueAt } = await fixture(t, {
    bind: async () => source,
    collect: async () => {
      reads++;
      if (reads === 1) return "failed";
      return {
        items: Array.from({ length: 30 }, (_, i) => ({
          id: String(i),
          source: "public",
          url: null,
          title: String(i),
          detail: reads > 3 ? "later" : "first",
          publishedAt: null,
        })),
        partial: false,
      };
    },
  });
  await run(0, async (w) => {
    await w.submit(
      {
        ...plan,
        source,
        selection: {
          appId: source.appId,
          serviceId: source.serviceId,
          stamp: "stamp",
          tool: "guanlan_news_recent",
          query: "",
        },
        content: { kind: "collection", short: false },
      },
      "fingerprint",
    );
    await w.control("a", "pause");
  });
  await run(hour);
  await run(hour + 1000, async (w) => {
    await w.control("a", "resume");
  });
  for (let i = 3; i <= 11; i++) await run(i * hour);
  assert.equal(reads, 9);
  const before = await read();
  assert.deepEqual(
    before?.checks?.slice(0, 3).map((c) => c.result),
    ["paused", "missed", "failed"],
  );
  assert.equal(before?.checks?.[3]?.added, 30);
  assert.equal(before?.checks?.[4]?.added, 0);
  assert.equal(before?.checks?.[5]?.updated, 18);
  assert.equal(before?.checks?.[5]?.partial, true);
  assert.equal(before?.findings?.length, 48);
  assert.equal(before?.body, null);
  await run(dueAt - 300000);
  await run(dueAt);
  assert.match((await read())?.body ?? "", /新增 30 条，更新 18 条/);
  assert.equal(reads, 9);
});
