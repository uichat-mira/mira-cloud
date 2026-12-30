// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it } from "vitest";
import { PrototypeApp } from "../src/pages/workspace";
import { readJobs, saveAssignment } from "../src/features/work/night/jobs";
import { recordDecision } from "../src/features/work/decision-state";
import { createDelegationDraft } from "../src/features/work/delegation-document";
import {
  acceptTogether,
  acceptedPlan,
  saveNight,
  exampleIntent,
} from "../src/features/work/night/record";
import { advance, start, DEADLINE } from "../src/features/work/overnight-model";
import { nightRunKey } from "../src/features/work/overnight-plan";

async function open(path: string) {
  const page = render(
    <MemoryRouter initialEntries={[path]}>
      <PrototypeApp />
    </MemoryRouter>,
  );
  await screen.findByRole("navigation", { name: "业务工作台" });
  return page;
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

it("opens the exact readable version without granting access or creating work on cancel", async () => {
  await open("/artifacts/brand-proposal?view=versions");
  click("基于这版再交代");
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("品牌叙事初稿 · v2");
  expect(dialog).toHaveTextContent("示例元数据 · 文档 · 来源《新品牌定位与故事》 · R03");
  expect(dialog).toHaveTextContent("未提供正文");
  expect(dialog).toHaveTextContent("不沿用原委托的授权");
  click("取消");
  expect(readJobs()).toHaveLength(0);
  expect(screen.getByRole("region", { name: "成果版本" })).toBeInTheDocument();

  click("基于这版再交代");
  const intent = "列出后续访谈需要补充的资料";
  fireEvent.change(screen.getByRole("textbox", { name: "你想让我做什么？" }), {
    target: { value: intent },
  });
  click("核对安排");
  expect(readJobs()).toHaveLength(0);
  click("确认并交代");
  expect(await screen.findByRole("heading", { name: intent })).toBeInTheDocument();
  expect(screen.getByText(/引用 · 品牌叙事初稿 · v2/)).toBeInTheDocument();
  expect(readJobs()).toMatchObject([
    {
      state: "received",
      source: {
        title: "品牌叙事初稿",
        version: "v2",
        excerpt: expect.stringContaining("未提供正文"),
      },
    },
  ]);
});

it.each([
  "/artifacts/missing",
  "/artifacts/market-note?scenario=empty",
  "/artifacts/market-note?scenario=unavailable",
])("does not expose reuse for %s", async (path) => {
  await open(path);
  expect(screen.queryByRole("button", { name: "基于这版再交代" })).toBeNull();
});

it("counts accepted jobs and an actionable morning decision only once, retaining the failed report", async () => {
  const draft = acceptTogether(createDelegationDraft("overnight", exampleIntent));
  const plan = draft && acceptedPlan(draft);
  if (!draft || !plan) throw new Error("Expected an accepted overnight example");
  const pending = advance(start(plan));
  saveNight(null, draft, pending);
  saveAssignment({ title: "补充资料", intent: "补充资料", terms: [], recurring: false });
  recordDecision({ taskId: "market-research", choice: "rejected" });
  recordDecision({ taskId: "brand-direction", choice: "新开店的独立开发者" });
  const page = await open("/?scenario=active");
  expect(screen.getByText("有 1 件事需要你处理，5 件工作在手边。")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /补充资料 · 已接收/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "全部待处理 · 1 项" }));
  const queue = within(screen.getByRole("region", { name: "待处理列表" }));
  expect(queue.getByRole("link", { name: /一份摘要待你决定/ })).toHaveAttribute(
    "href",
    "/?night=progress",
  );
  expect(queue.queryByText("当前没有需要你处理的事项。")).toBeNull();
  page.unmount();
  saveNight(null, draft, advance(pending, DEADLINE, "failed"));
  const latest = await open("/?scenario=active");
  expect(screen.getByText("有 0 件事需要你处理，5 件工作在手边。")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /送达失败 · 查看原稿/ })).toBeInTheDocument();
  latest.unmount();
  await open("/artifacts");
  expect(screen.getByRole("link", { name: /送达失败 · 查看原稿/ })).toBeInTheDocument();
});

it("avoids claiming accurate totals when the overnight record is incomplete", async () => {
  sessionStorage.setItem(nightRunKey, "incomplete");
  await open("/?scenario=active");
  expect(screen.getByText(/部分工作记录暂时无法读取/)).toBeInTheDocument();
  expect(screen.queryByText(/件工作在手边/)).toBeNull();
});
