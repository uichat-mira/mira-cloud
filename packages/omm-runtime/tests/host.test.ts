import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rename, writeFile, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  openWriter,
  ensureSpace,
  viewReport,
  Conflict,
  editSpace,
  overview,
  type Synthesize,
  type Plan,
} from "../src/index.ts";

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
  const retry = new Set<string>();
  async function run(
    at: number,
    command?: (w: Awaited<ReturnType<typeof openWriter>>) => Promise<void>,
  ) {
    now = at;
    const w = await openWriter(
      v,
      s,
      async (p) =>
        denied.has(p.occurrence) ? "revoked" : retry.has(p.occurrence) ? "retry" : "allow",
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
  return {
    plan,
    denied,
    retry,
    run,
    dueAt,
    hour,
    advance: (ms: number) => {
      now += ms;
    },
    read: (id = "a") => viewReport(v, s, id),
    v,
    s,
  };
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

async function research(t: TestContext, synthesize?: Synthesize) {
  const selection = {
    appId: "example",
    serviceId: "news",
    stamp: "stamp",
    tool: "guanlan_news_recent",
    query: "",
  } as const;
  const readers = {
    bind: async () => ({
      ...selection,
      resource: "https://example.org",
      revision: 1,
      compatibilityRevision: "1",
    }),
    collect: async (plan: Plan) => ({
      items:
        plan.occurrence === "empty"
          ? []
          : [
              {
                id: "one",
                source: "news",
                title: "首条",
                detail: "",
                url: null,
                publishedAt: null,
              },
            ],
      partial: true,
    }),
    synthesize,
  };
  const f = await fixture(t, readers);
  async function save(occurrence = "a", timing: "soon" | "overnight" = "soon") {
    return editSpace(
      f.v,
      f.s,
      {
        action: "save",
        occurrence,
        intervalHours: 2,
        intent: "我的委托",
        sourceId: null,
        version: 0,
        timing,
        deadline: timing === "soon" ? null : f.dueAt,
        outline: {
          goal: "整理",
          kind: "research",
          focus: "行业",
          question: "",
          replies: [],
          selection,
          ...(occurrence === "list" ? {} : { deliverable: "brief" }),
        },
      },
      () => 0,
    );
  }
  async function accept(...ids: string[]) {
    for (const id of ids) await save(id);
    await f.run(0, async (w) => {
      for (const id of ids) await w.confirm(id, 1, f.plan.grantId, id, true);
    });
  }
  return { ...f, readers, save, accept };
}

test("only a reviewed research brief runs once after collection and exposes its body at delivery", async (t) => {
  let calls = 0;
  const { run, read, save, readers, v, s, plan } = await research(t);
  await save();
  const confirm = (w: Awaited<ReturnType<typeof openWriter>>, reviewed: boolean) =>
    w.confirm("a", 1, plan.grantId, "fingerprint", reviewed);
  await run(0, async (w) => {
    await assert.rejects(confirm(w, true), Conflict);
  });
  readers.synthesize = async (p, findings, checks) => {
    calls++;
    assert.equal(p.work?.focus, "行业");
    assert.equal(findings.length, 1);
    assert.deepEqual(
      checks.map((c) => c.result),
      ["checked", "checked"],
    );
    return {
      synthesis: { status: "written", references: [1], input: 30, output: 10, model: "local" },
      body: "行业消息 [1]",
    };
  };
  await run(0, async (w) => {
    await assert.rejects(
      w.submit(
        { ...plan, work: { deliverable: "brief", version: 1, intent: "绕过核对" } },
        "direct",
      ),
      Conflict,
    );
    await assert.rejects(confirm(w, false), Conflict);
    await confirm(w, true);
  });
  assert.equal(await run(3000), 63000);
  assert.equal(await run(63000), 85000);
  assert.equal(calls, 0);
  assert.equal(await run(85000), 120000);
  assert.equal(calls, 1);
  const ready = await read();
  assert.equal(ready?.body, null);
  assert.equal(ready?.synthesis?.status, "written");
  assert.deepEqual(ready?.synthesis?.references, [1]);
  readers.synthesize = undefined;
  await run(90000, async (w) => {
    await confirm(w, true);
  });
  await run(120800);
  const delivered = await read();
  assert.match(delivered?.body ?? "", /行业消息 \[1\][\s\S]*有 2 次未覆盖/);
  const [item] = await overview(v, s);
  assert.equal(item?.report?.body, undefined);
  assert.deepEqual(item?.report?.synthesis, delivered?.synthesis);
  assert.equal(calls, 1);
});

test("no generation for lists, paused or empty briefs, even after reopening", async (t) => {
  let calls = 0;
  const { run, read, accept } = await research(t, async () => {
    calls++;
    return { synthesis: { status: "invalid" } };
  });
  await accept("list", "empty", "paused");
  await run(3000);
  await run(5000, async (w) => {
    await w.control("paused", "pause");
  });
  await run(63000);
  assert.equal(await run(85000), 115000);
  assert.equal((await read("list"))?.status, "scheduled");
  assert.equal((await read("empty"))?.synthesis?.status, "empty");
  assert.equal((await read("paused"))?.synthesis?.status, "paused");
  await run(115000);
  await run(120000);
  const list = await read("list");
  assert.equal(list?.synthesis, undefined);
  assert.match(list?.body ?? "", /^资料采集记录/);
  assert.equal(calls, 0);
});

test("turning generation off after acceptance preserves collection and prevents catch-up writes", async (t) => {
  const { run, read, accept, readers } = await research(t, async () =>
    assert.fail("unexpected model call"),
  );
  await accept("a");
  await run(3000);
  await run(63000);
  const generate = readers.synthesize;
  readers.synthesize = undefined;
  await run(85000);
  readers.synthesize = generate;
  await run(120000);
  const report = await read();
  assert.equal(report?.synthesis?.status, "unavailable");
  assert.match(report?.body ?? "", /成功读取 2 次/);
});

test("revocation after generation cancels, failed or ungrounded drafts keep only coverage", async (t) => {
  const { run, denied, read, accept } = await research(t, async (p) => {
    if (p.occurrence === "denied") denied.add("denied");
    return {
      synthesis: {
        status: p.occurrence === "limit" ? "limit" : "written",
        references: [p.occurrence === "invalid" ? 2 : 1],
      },
      body: "不可见",
    };
  });
  await accept("denied", "limit", "invalid");
  await run(63000);
  await run(85000);
  await run(120000);
  const cancelled = await read("denied");
  assert.equal(cancelled?.reason, "revoked");
  assert.equal(cancelled?.body, null);
  assert.equal(cancelled?.findings, undefined);
  assert.equal(cancelled?.synthesis, undefined);
  for (const key of ["limit", "invalid"]) {
    const report = await read(key);
    assert.equal(report?.synthesis?.status, key);
    assert.equal(report?.synthesis?.references, undefined);
    assert.match(report?.body ?? "", /成功读取 1 次/);
    assert.doesNotMatch(report?.body ?? "", /不可见/);
  }
});

test("overnight fallback survives a late model answer with the real gaps and preparation time", async (t) => {
  const { run, advance, save, plan, dueAt, hour, read } = await research(
    t,
    async (_p, _items, checks) => {
      assert.equal(checks.length, 6);
      assert.equal(checks[5]?.result, "missed");
      advance(310000);
      return { synthesis: { status: "written", references: [1] }, body: "逾期稿" };
    },
  );
  await save("a", "overnight");
  await run(0, async (w) => {
    await w.confirm("a", 1, plan.grantId, "a", true);
  });
  await run(hour);
  await run(dueAt - 300000);
  const report = await read();
  assert.equal(report?.preparedAt, dueAt - 300000);
  assert.equal(report?.deliveredAt, dueAt + 10000);
  assert.equal(report?.synthesis?.status, "uncertain");
  assert.match(report?.body ?? "", /计划 6 次，成功读取 1 次/);
  assert.doesNotMatch(report?.body ?? "", /逾期稿/);
});

test("a transient post-generation grant failure cannot re-run the model or expose the unverified draft", async (t) => {
  let calls = 0;
  const { run, advance, accept, retry, read } = await research(t, async () => {
    calls++;
    advance(10000);
    retry.add("a");
    return { synthesis: { status: "written", references: [1] }, body: "未复核" };
  });
  await accept("a");
  await run(63000);
  assert.equal(await run(85000), 120000);
  retry.clear();
  await run(120000);
  const report = await read();
  assert.equal(report?.synthesis?.status, "uncertain");
  assert.equal(report?.status, "delivered");
  assert.doesNotMatch(report?.body ?? "", /未复核/);
  assert.equal(calls, 1);
});
