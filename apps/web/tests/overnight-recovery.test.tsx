// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { it, expect, vi } from "vitest";
import {
  advance,
  start,
  beginCheck,
  changeFrequency,
  finish,
  failCheck,
  receiveCancellation,
  retryDelivery,
  isSession,
  summarize,
  decide,
  reviseDraft,
  DEADLINE,
  type Session,
} from "../src/features/work/overnight-model";
import { createDelegationDraft } from "../src/features/work/delegation-document";
import { RecoveryControls } from "../src/features/work/night/recovery";
import OvernightWork from "../src/features/work/overnight-work";

const initial = start({ frequency: 1, subject: "AI 产品晨报", makers: true, allowDraft: true });
const draft = createDelegationDraft("overnight");

function renderWork(from: Session) {
  const user = userEvent.setup();
  const more = vi.fn();
  function Work() {
    const [session, set] = useState(from);
    function update(next: Session) {
      expect(isSession(JSON.parse(JSON.stringify(next)))).toBe(true);
      set(next);
    }
    return (
      <>
        <RecoveryControls session={session} update={update} close={() => {}} />
        <OvernightWork
          draft={draft}
          session={session}
          update={update}
          back={() => {}}
          reset={() => {}}
          onContinue={more}
        />
      </>
    );
  }
  render(<Work />);
  const click = async (name: string | RegExp) =>
    user.click(await screen.findByRole("button", { name }));
  return { user, click, more };
}

it("keeps the original rule for a running slot and records a failed slot without a finding", () => {
  const running = beginCheck(initial);
  const changed = changeFrequency(running, 3);
  const done = advance(changed, DEADLINE);
  expect(done.checks.slice(0, 2)).toMatchObject([
    { at: 1320, rule: { version: 1, frequency: 1 } },
    { at: 1500, rule: { version: 2, frequency: 3 } },
  ]);
  const failure = failCheck(changed);
  expect(failure).toMatchObject({
    decision: "none",
    checks: [{ kind: "failed", rule: { version: 1 } }],
  });
  expect(advance(failure, DEADLINE).checks).toHaveLength(4);
  expect(isSession(failure)).toBe(true);
  expect(isSession({ ...running, now: running.now + 1 })).toBe(false);
});

it("distinguishes an unverified slot from a quiet one when the only check fails", async () => {
  const { click } = renderWork(start({ ...initial.plan, frequency: 24 }));
  await click(/停在检查中/);
  await click(/模拟本期检查失败/);
  expect(screen.getByRole("region", { name: "托管进度" })).toHaveTextContent("检查没能完成");
  await click("直达 09:00");
  const report = screen.getByRole("article", { name: "最终报告" });
  expect(report).toHaveTextContent("无法判断");
  expect(report).toHaveTextContent("检查失败");
  expect(report).not.toHaveTextContent("没有重要变化");
});

it("keeps failed delivery separate from generation and retries the same report exactly once", async () => {
  const { click, more } = renderWork(initial);
  await click(/模拟送达失败/);
  const report = screen.getByRole("article", { name: "最终报告" });
  expect(report).toHaveTextContent("09:00 送达失败");
  expect(report).toHaveTextContent("部分完成");
  expect(report).toHaveTextContent("申请已失效");
  await click("重试送达");
  expect(report).toHaveTextContent("09:15 已补交");
  expect(report).toHaveTextContent("比约定晚 15 分钟");
  await click("基于晨报再交代");
  expect(more).toHaveBeenCalledOnce();
  const failed = advance(initial, DEADLINE, "failed");
  const retried = retryDelivery(failed);
  expect(retried.checks).toBe(failed.checks);
  expect(retryDelivery(retried)).toBe(retried);
  expect(isSession({ ...retried, deliveredAt: DEADLINE })).toBe(false);
});

it("requests cancellation and waits for evidence, even when a result wins the race", async () => {
  const { click } = renderWork(initial);
  await click(/停在检查中/);
  await click("管理委托");
  await click("提前结束");
  await click("确认结束");
  expect(screen.queryByRole("button", { name: "生成结案摘要" })).toBeNull();
  await click("检查先完成");
  expect(screen.queryByRole("button", { name: "审阅摘要" })).toBeNull();
  await click("生成结案摘要");
  expect(screen.getByRole("region", { name: "结案摘要" })).toHaveTextContent("晴窗");
  const request = finish(beginCheck(initial));
  expect(summarize(request)).toBe(request);
  const cancelled = receiveCancellation(request, "cancelled");
  expect(cancelled.checks).toHaveLength(0);
  expect(receiveCancellation(cancelled, "finished")).toBe(cancelled);
  expect(isSession(cancelled)).toBe(true);
});

it("reopens a revised draft for a new review and exposes both versions under the same timeline", async () => {
  const { user, click } = renderWork(advance(initial));
  await click("审阅摘要");
  await click("退回修改");
  await click("修改后再审");
  await click("审阅摘要");
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("私信草稿 v2");
  expect(within(dialog).queryByRole("button", { name: "退回修改" })).toBeNull();
  await click("允许一次");
  await user.click(screen.getByText("委托经过"));
  await user.click(screen.getByText("回看委托与原话"));
  expect(screen.getByRole("region", { name: "完整委托" })).toHaveTextContent(draft.intent);
  await user.click(screen.getByText(/已同意本次摘要/));
  expect(screen.getAllByText(/小林 · 私信草稿 v2/)).toHaveLength(2);
  const expired = advance(decide(advance(initial), "returned"), DEADLINE);
  expect(reviseDraft(expired)).toBe(expired);
});
