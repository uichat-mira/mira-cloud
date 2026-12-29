import { expect, it } from "vitest";
import {
  advance,
  beginCheck,
  DEADLINE,
  failCheck,
  pause,
  resume,
  retryDelivery,
  start,
  type Plan,
} from "../src/features/work/overnight-model";
import { checkSummary, reportSource } from "../src/features/work/night/coverage";

const plan: Plan = { subject: "AI 行业晨报", frequency: 1, makers: true, allowDraft: true };

it("carries the verified finding and each limitation into the same follow-up across a retry", () => {
  const first = advance(start(plan));
  const failed = failCheck(beginCheck(first));
  const resumed = resume(advance(pause(failed), 24 * 60 + 15));
  const delivery = advance(resumed, DEADLINE, "failed");
  const summary = checkSummary(delivery.checks);
  expect(summary).toMatchObject({ checked: 10, covered: 9, quiet: 7 });
  const source = reportSource(delivery);
  expect(source).toMatchObject({ version: "v1", title: plan.subject });
  expect(source.excerpt).toContain("晴窗");
  expect(source.excerpt).toContain("23:00 · 检查失败");
  expect(source.excerpt).toContain("暂停期间跳过 1 次（00:00）");
  expect(source.excerpt).toContain("06:00 · 部分完成");
  expect(source.excerpt).toContain("未核实");
  expect(source.excerpt).not.toContain("小林");
  expect(reportSource(retryDelivery(delivery))).toEqual(source);
});

it("never describes a night of missed checks as verified quiet", () => {
  const one = start({ ...plan, frequency: 24 });
  const failed = reportSource(advance(failCheck(beginCheck(one)), DEADLINE));
  const skipped = reportSource(advance(pause(one), DEADLINE));
  expect(failed.excerpt).toContain("检查 1 次");
  expect(failed.excerpt).toContain("检查失败");
  expect(skipped.excerpt).toContain("检查 0 次");
  expect(skipped.excerpt).toContain("暂停期间跳过");
  for (const source of [failed, skipped]) {
    expect(source.excerpt).toContain("无法判断");
    expect(source.excerpt).not.toContain("没有重要变化");
  }
});
