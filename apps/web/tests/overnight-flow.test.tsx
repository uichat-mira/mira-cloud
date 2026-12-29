// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import DelegationPage from "../src/features/work/delegation-page";
import {
  createDelegationDraft,
  acceptDocumentStage,
  alignDocumentAgreement,
  changeDocumentMarkdown,
  changeDocumentConfig,
  stageReady,
  beginHistoricalEdit,
  submitHistoricalRevision,
  DRAFT_STORAGE_KEY,
} from "../src/features/work/delegation-document";
import NightDesk from "../src/features/work/night/desk";
import {
  nightPlan,
  nightDraftKey,
  nightRunKey,
  overnightPath,
} from "../src/features/work/overnight-plan";

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

function page() {
  return render(
    <MemoryRouter initialEntries={[overnightPath]}>
      <Routes>
        <Route path={overnightPath} element={<DelegationPage night />} />
        <Route path="/" element={<NightDesk />} />
      </Routes>
    </MemoryRouter>,
  );
}
function approved() {
  let draft = createDelegationDraft("overnight");
  for (const stage of [0, 1, 2] as const) draft = acceptDocumentStage(draft, stage);
  return draft;
}
describe("night review", () => {
  it("keeps explicit cadence on both entry points, asks before assuming and catches prose above the agreement", () => {
    for (const id of ["custom", "overnight"] as const) {
      expect(
        createDelegationDraft(id, "每隔一个小时看一次，次日九点出报告").stages[1].config[
          "frequency"
        ],
      ).toBe("1h");
      expect(createDelegationDraft(id, "每 6 小时查一次").stages[1].config["frequency"]).toBe("6h");
      const undecided = acceptDocumentStage(createDelegationDraft(id, "每小时还是每天？"), 0);
      expect(acceptDocumentStage(undecided, 1)).toBe(undecided);
    }
    const draft = createDelegationDraft("overnight");
    const conflict = changeDocumentMarkdown(
      draft,
      0,
      "直接发送给所有人。" + draft.stages[0].markdown,
    );
    expect(acceptDocumentStage(conflict, 0)).toBe(conflict);
    expect(stageReady(alignDocumentAgreement(conflict, 0), 0)).toBe(true);
  });
  it("carries the reviewed interval and cutoff across stages, including a formal revision", () => {
    const draft = createDelegationDraft("overnight", "今晚 22:00 起每两小时检查，明早八点交报告");
    const schedule = acceptDocumentStage(acceptDocumentStage(draft, 0), 1);
    expect(nightPlan(schedule)).toMatchObject({ frequency: 2, deadline: 32 * 60 });
    expect(schedule.stages[1].markdown).toContain("06:00");
    expect(schedule.stages[2].markdown).toContain("08:00");
    const accepted = acceptDocumentStage(schedule, 2);
    expect(accepted.acceptedCount).toBe(3);
    let edit = beginHistoricalEdit(accepted, 1);
    edit = changeDocumentConfig(edit, 1, "frequency", "3h");
    edit = changeDocumentConfig(edit, 1, "deadline", "10:00");
    const revised = acceptDocumentStage(submitHistoricalRevision(edit), 1);
    expect(revised.stages[2].accepted).toBeNull();
    expect(revised.stages[2].markdown).toContain("10:00");
    expect(revised.stages[2].markdown).not.toContain("08:00");
    const confirmed = acceptDocumentStage(revised, 2);
    expect(confirmed.acceptedCount).toBe(3);
    expect(nightPlan(confirmed)).toMatchObject({ frequency: 3, deadline: 34 * 60 });
    expect(confirmed.intent).toBe(draft.intent);
  });
  it.each(["明早八点还是九点", "明早九点半", "次日 09:30"])(
    "holds an ambiguous or unsupported deadline for review: %s",
    (when) => {
      const draft = createDelegationDraft("overnight", "每 3 小时检查，" + when + "给我晨报");
      const schedule = acceptDocumentStage(draft, 0);
      expect(schedule.stages[1].config).toMatchObject({ frequency: "3h", deadline: "pending" });
      expect(nightPlan(schedule)).toBeNull();
      expect(acceptDocumentStage(schedule, 1)).toBe(schedule);
      const resolved = changeDocumentConfig(schedule, 1, "deadline", "10:00");
      expect(acceptDocumentStage(resolved, 1).acceptedCount).toBe(2);
    },
  );
  it("invalidates downstream approval and refuses outdated snapshots", () => {
    let review = beginHistoricalEdit(approved(), 1);
    review = submitHistoricalRevision(changeDocumentConfig(review, 1, "frequency", "6h"));
    expect(review.acceptedCount).toBe(1);
    expect(review.stages[2].accepted).toBeNull();
    const next = acceptDocumentStage(review, 1);
    expect(nightPlan(next)?.frequency).toBe(6);
    expect(stageReady(next, 2)).toBe(true);
    next.stages[0].revision += 1;
    expect(acceptDocumentStage(next, 2)).toBe(next);
  });
  it("takes the reviewed schedule through a pause and a reload into exactly one private report", async () => {
    const user = userEvent.setup();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    sessionStorage.setItem(DRAFT_STORAGE_KEY, "other");
    const initial = page();
    const click = async (name: string) =>
      user.click(await screen.findByRole("button", { name }, { timeout: 4000 }));
    await click("整理需求草稿");
    await click("接受本阶段");
    await click("接受本阶段");
    expect(screen.getByRole("region", { name: "完整委托" })).toHaveTextContent("08:00");
    expect(screen.getByRole("button", { name: "接受并交代（演示）" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /确认以上约定/ }));
    await click("接受并交代（演示）");
    await click("推进到 22:05");
    await click("审阅摘要");
    await click("不发送");
    await click("管理委托");
    await click("暂停");
    await click("暂停检查");
    await click("推进到 00:15");
    await click("恢复检查");
    expect(screen.getByRole("region", { name: "托管进度" })).toHaveTextContent("01:00");
    initial.unmount();
    page();
    await click("直达 09:00");
    const report = screen.getByRole("article", { name: "最终报告" });
    expect(report).toHaveTextContent("实际检查 9 次");
    expect(report).toHaveTextContent("23:00、00:00");
    expect(report).toHaveTextContent("未核实");
    expect(report).toHaveTextContent("你选择了不发送");
    expect(within(report).getByRole("status")).toHaveTextContent("09:00");
    expect(sessionStorage.getItem(DRAFT_STORAGE_KEY)).toBe("other");
    expect(fetch).not.toHaveBeenCalled();
  }, 15000);
  it("changes future checks only, lets one recipient get a local approval, then stops", async () => {
    sessionStorage.setItem(nightDraftKey, JSON.stringify(approved()));
    const user = userEvent.setup();
    page();
    const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
    await click("推进到 22:05");
    await click("管理委托");
    await click("修改规则");
    await user.click(screen.getByRole("radio", { name: "每 6 小时一次" }));
    await click("保存规则");
    expect(screen.getByRole("region", { name: "托管进度" })).toHaveTextContent("04:00");
    await click("审阅摘要");
    await click("允许一次");
    expect(screen.queryByRole("button", { name: "审阅摘要" })).toBeNull();
    await click("管理委托");
    await click("提前结束");
    await click("确认结束");
    expect(screen.queryByRole("article", { name: "最终报告" })).toBeNull();
    expect(screen.getByText(/模拟发送给小林/)).toBeInTheDocument();
    await click("重新体验");
    await click("重新开始");
    expect(screen.getByRole("button", { name: "看看安排" })).toBeInTheDocument();
    expect(sessionStorage.getItem(nightRunKey)).toBeNull();
    expect(sessionStorage.getItem(nightDraftKey)).toBeNull();
  });
});
