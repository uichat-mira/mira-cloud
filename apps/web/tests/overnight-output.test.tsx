// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { advance, finish, pause, start, type Plan } from "../src/features/work/overnight-model";
import {
  NightFinding,
  OvernightDecision,
  OvernightReport,
} from "../src/features/work/overnight-output";

const plan: Plan = {
  subject: "AI 行业晨报",
  makers: true,
  frequency: 1,
  allowDraft: true,
  deadline: 2040,
};

describe("overnight findings and delivery", () => {
  it("shows the same source and judgment before and after delivery, and restores focus", async () => {
    const user = userEvent.setup();
    const first = advance(start(plan));
    const ready = advance(first, 2035);
    const view = render(<NightFinding session={first} />);
    for (const state of ["running", "delivered"]) {
      if (state === "delivered") view.rerender(<OvernightReport session={advance(ready)} />);
      const source = screen.getByRole("button", { name: "查看原始记录" });
      await user.click(source);
      const dialog = screen.getByRole("dialog", { name: /晴窗/ });
      expect(dialog).toHaveTextContent("22:00");
      expect(dialog).toHaveTextContent("虚构来源");
      expect(dialog).toHaveTextContent("macOS");
      expect(dialog).toHaveTextContent("我的判断");
      await user.keyboard("{Escape}");
      expect(source).toHaveFocus();
    }
  });

  it("distinguishes waiting, ending and delivery with the chosen authorization deadline", async () => {
    const user = userEvent.setup();
    const ready = advance(start(plan), 2035);
    const view = render(
      <>
        <OvernightDecision
          session={ready}
          onDecide={() => {
            throw new Error("Review must not authorize");
          }}
        />
        <OvernightReport session={ready} />
      </>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("09:55 已生成，等待 10:00 送达");
    await user.click(screen.getByRole("button", { name: "审阅摘要" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("小林");
    expect(dialog).toHaveTextContent("私信草稿 v1");
    expect(dialog).toHaveTextContent("10:00 到期");
    expect(within(dialog).getByRole("button", { name: "退回修改" })).toBeEnabled();
    await user.keyboard("{Escape}");
    for (const final of [finish(ready), advance(ready)]) {
      view.rerender(<OvernightReport session={final} />);
      expect(screen.getByRole("status")).toHaveTextContent(
        final.status === "ended" ? "未送达" : "10:00 已送达",
      );
      expect(screen.getByRole("article")).toHaveTextContent("摘要申请已失效");
    }
  });

  it("does not infer a quiet night or show a source when every check was skipped", () => {
    render(<OvernightReport session={advance(pause(start(plan)), 2040)} />);
    const report = screen.getByRole("article");
    expect(report).toHaveTextContent("实际检查 0 次");
    expect(report).toHaveTextContent("无法判断");
    expect(report).not.toHaveTextContent("没有重要变化");
    expect(screen.queryByRole("button", { name: "查看原始记录" })).toBeNull();
  });
});
