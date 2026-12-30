import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import type { Wake } from "@earendil-works/pi-durable";
import { openPrivateSpace } from "../src/space.ts";

const evening = Date.parse("2026-12-30T21:50:00+08:00");
const dueAt = Date.parse("2026-12-31T09:00:00+08:00");
const occurrence = "morning/2026-12-31/rev-1";
const plan = { occurrence, dueAt };
type Space = Awaited<ReturnType<typeof openPrivateSpace>>;

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "omm-private-"));
  const clock = { now: evening };
  const spaces = new Set<Space>();
  const errors: unknown[] = [];
  t.after(async () => {
    for (const space of spaces) await space.close();
    await rm(directory, { recursive: true });
    assert.deepEqual(errors, []);
  });
  return {
    clock,
    async open(key = "a", onWake?: (wake: Wake) => void) {
      const space = await openPrivateSpace(directory, key, {
        ...(onWake && { onWake }),
        now: () => clock.now,
        onReport: (error) => errors.push(error),
      });
      spaces.add(space);
      return space;
    },
    async close(space: Space) {
      await space.close();
      spaces.delete(space);
    },
  };
}

test("a sleeping task survives two reopens and publishes exactly one private receipt", async (t) => {
  const { clock, open, close } = await fixture(t);
  const night = await open();
  const tasks = await Promise.all(Array.from({ length: 8 }, () => night.schedule(plan)));
  assert.equal(new Set(tasks).size, 1);
  await t.waitFor(() => assert.deepEqual(night.wake(), { active: false, at: dueAt }));
  await close(night);

  clock.now = dueAt - 5 * 60_000;
  const morning = await open();
  await morning.prepare(occurrence, "晨报正文");
  await morning.prepare(occurrence, "晨报正文");
  assert.deepEqual(await morning.read(occurrence), {
    status: "ready",
    dueAt,
    deliveredAt: null,
    body: null,
  });
  await close(morning);

  clock.now = dueAt;
  const delivery = await open();
  const receipt = { status: "delivered", dueAt, deliveredAt: dueAt, body: "晨报正文" };
  await t.waitFor(async () => assert.deepEqual(await delivery.read(occurrence), receipt));
  await close(delivery);

  clock.now += 3600_000;
  const later = await open();
  later.resume();
  assert.equal(await later.schedule(plan), tasks[0]);
  assert.equal(await later.cancel(occurrence), "delivered");
  assert.deepEqual(await later.read(occurrence), receipt);
  await t.waitFor(() => assert.deepEqual(later.wake(), { active: false }));
});

test("private spaces isolate identical occurrence keys and reject a second writer", async (t) => {
  const { open, close, clock } = await fixture(t);
  const a = await open("alice");
  await assert.rejects(open("../alice"), /Invalid private space/);
  await assert.rejects(open("alice"), /locked/);
  const b = await open("bob");
  await a.schedule(plan);
  await a.prepare(occurrence, "甲的报告");
  assert.equal(await b.read(occurrence), undefined);
  await assert.rejects(b.prepare(occurrence, "乙的报告"), /Unknown delivery/);
  assert.equal(await b.read(occurrence), undefined);
  await b.schedule(plan);
  await b.prepare(occurrence, "乙的报告");
  await close(a);
  await close(b);
  clock.now = dueAt;
  const [alice, bob] = await Promise.all([open("alice"), open("bob")]);
  await t.waitFor(async () => {
    assert.equal((await alice.read(occurrence))?.body, "甲的报告");
    assert.equal((await bob.read(occurrence))?.body, "乙的报告");
  });
});

test("ending work before delivery cancels a prepared report even across a restart", async (t) => {
  const { open, close, clock } = await fixture(t);
  const a = await open();
  await a.schedule(plan);
  await a.prepare(occurrence, "未交付的草稿");
  assert.equal(await a.cancel(occurrence), "cancelled");
  await close(a);
  clock.now = dueAt;
  const b = await open();
  await assert.rejects(b.prepare(occurrence, "未交付的草稿"), /cancelled/);
  assert.deepEqual(await b.read(occurrence), {
    status: "cancelled",
    dueAt,
    deliveredAt: null,
    body: null,
  });
});

test("no content by the deadline cannot become a successful delivery", async (t) => {
  const { open, close, clock } = await fixture(t);
  const a = await open();
  await a.schedule(plan);
  await close(a);
  clock.now = dueAt + 1;
  const b = await open();
  await assert.rejects(b.prepare(occurrence, "迟到的报告"), /Delivery closed/);
  await t.waitFor(async () => assert.equal((await b.read(occurrence))?.status, "missing"));
  assert.equal((await b.read(occurrence))?.deliveredAt, null);
});

test("invalid input and a conflicting retry never overwrite the accepted occurrence", async (t) => {
  const { open } = await fixture(t);
  const a = await open();
  await assert.rejects(a.read("\ud800"), /Invalid occurrence/);
  await assert.rejects(a.schedule({ occurrence, dueAt: evening }), /future/);
  assert.equal(await a.read(occurrence), undefined);
  await a.schedule(plan);
  await assert.rejects(a.schedule({ occurrence, dueAt: dueAt + 1 }), /Conflicting delivery/);
  await assert.rejects(a.prepare(occurrence, "   "), /Invalid report/);
  await a.prepare(occurrence, "第一版");
  await assert.rejects(a.prepare(occurrence, "另一版"), /Conflicting report/);
  assert.equal((await a.read(occurrence))?.dueAt, dueAt);
});

test("a late cancel cannot overtake the wake at the deadline", { timeout: 3000 }, async (t) => {
  const { clock, open } = await fixture(t);
  const a = await open();
  await a.schedule(plan);
  await a.prepare(occurrence, "如约交付");
  await t.waitFor(() => assert.deepEqual(a.wake(), { active: false, at: dueAt }));
  clock.now = dueAt;
  assert.equal(await a.cancel(occurrence), "delivered");
  assert.equal((await a.read(occurrence))?.body, "如约交付");
});

test("Pi wakes an open space without a host polling or manually advancing the clock", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "omm-timer-"));
  const space = await openPrivateSpace(directory, "timer");
  try {
    const deadline = Date.now() + 500;
    await space.schedule({ occurrence, dueAt: deadline });
    await space.prepare(occurrence, "定时交付");
    await t.waitFor(
      async () => {
        const receipt = await space.read(occurrence);
        assert.equal(receipt?.body, "定时交付");
        assert.ok(receipt?.deliveredAt && receipt.deliveredAt >= deadline);
      },
      { timeout: 5000 },
    );
  } finally {
    await space.close();
    await rm(directory, { recursive: true });
  }
});

test("host wakes only the due space, records a late reopen and resumes the next deadline", async (t) => {
  const { clock, open, close } = await fixture(t);
  const alarms = new Map<string, Wake>();
  const connect = (key: string) => open(key, (wake) => alarms.set(key, wake));
  const later = dueAt + 60_000;
  for (const [key, at] of [
    ["alice", dueAt],
    ["bob", later],
  ] as const) {
    const space = await connect(key);
    await space.schedule({ occurrence, dueAt: at });
    await space.prepare(occurrence, key);
    await t.waitFor(() => assert.deepEqual(alarms.get(key), { active: false, at }));
    await close(space);
  }

  clock.now = dueAt + 5_000;
  const due = [...alarms].filter(([, wake]) => wake.at !== undefined && wake.at <= clock.now);
  assert.deepEqual(
    due.map(([key]) => key),
    ["alice"],
  );
  const alice = await connect(due[0]![0]);
  await t.waitFor(async () => {
    assert.deepEqual(await alice.read(occurrence), {
      dueAt,
      deliveredAt: clock.now,
      body: "alice",
      status: "delivered",
    });
    assert.deepEqual(alarms.get("alice"), { active: false });
  });
  await close(alice);

  const bob = await connect("bob");
  assert.equal((await bob.read(occurrence))?.body, null);
  await t.waitFor(() => assert.deepEqual(bob.wake(), { active: false, at: later }));
  clock.now = later;
  bob.resume();
  await t.waitFor(async () => assert.equal((await bob.read(occurrence))?.body, "bob"));
});
