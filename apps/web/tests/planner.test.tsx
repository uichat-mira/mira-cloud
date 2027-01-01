// @vitest-environment jsdom
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { client, type Candidate } from "../src/features/desk/client";
import { Planner } from "../src/features/desk/planner";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const note: Candidate = {
  timing: "soon",
  deadline: null,
  intervalHours: 1,
  outline: { goal: "带工牌", kind: "note", focus: "", question: "", replies: [] },
};
const stream = (plan?: Candidate) => {
  const events: unknown[] = [{ event: "start" }, { event: "preview", goal: "待核对文字" }];
  if (plan)
    events.push({ event: "complete", plan, usage: { model: "local", input: 24, output: 10 } });
  return new Response(events.map((event) => JSON.stringify(event) + "\n").join(""));
};
const btn = (name: string) => screen.getByRole("button", { name });
function open(...responses: Response[]) {
  const requests: unknown[] = [];
  const fetcher = vi.fn(async (path: string, init: RequestInit) => {
    const body: unknown = JSON.parse(String(init.body ?? "null"));
    requests.push(body);
    if (path === "/api/v1/plans" || path.startsWith("/api/v1/services")) return responses.shift()!;
    if (path === "/api/v1/desk") return Response.json({ version: 1 });
    return Response.json(body);
  });
  vi.stubGlobal("fetch", fetcher);
  const close = vi.fn(),
    manual = vi.fn();
  render(
    <Planner
      editor={{}}
      api={client("session", vi.fn())}
      hosted
      collecting
      briefing
      close={close}
      authorize={vi.fn()}
      model="local"
      manual={manual}
    />,
  );
  const user = userEvent.setup();
  const click = async (name: string) => user.click(btn(name));
  return { user, click, requests, close, manual };
}
it("only hands off a reviewed version and clears consent when returning to edit", async () => {
  const { user, click, requests, close } = open(stream(note));
  await click("给自己留言");
  await click("让 Mira 整理");
  await screen.findByText("带工牌");
  expect(requests).toHaveLength(1);
  await click("核对安排");
  await screen.findByText("确认并交代");
  expect(btn("确认并交代").hasAttribute("disabled")).toBe(true);
  for (const box of screen.getAllByRole("checkbox")) await user.click(box);
  await click("返回修改");
  await click("修改");
  const goal = screen.getByLabelText("目标或正文");
  await user.clear(goal);
  await user.type(goal, "带门卡");
  await click("完成修改");
  await click("核对安排");
  await screen.findByText("确认并交代");
  expect(btn("确认并交代").hasAttribute("disabled")).toBe(true);
  expect(requests).toHaveLength(3);
  for (const box of screen.getAllByRole("checkbox")) await user.click(box);
  await click("确认并交代");
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(requests.at(-2)).toMatchObject({ action: "save", outline: { goal: "带门卡" } });
  expect(requests.at(-1)).toMatchObject({ action: "confirm", reviewed: true, version: 1 });
});
it("compares revisions, preserves the original and cannot run a research proposal", async () => {
  const report: Candidate = {
    ...note,
    outline: {
      ...note.outline,
      kind: "research",
      goal: "关注行业动态",
      question: "关注哪类项目？",
    },
  };
  const revised: Candidate = {
    ...report,
    outline: { ...report.outline, question: "", focus: "开源项目", replies: ["开源项目"] },
  };
  const { click, user, requests } = open(stream(report), stream(revised), stream(revised));
  await click("拟一份晨报");
  await click("让 Mira 整理");
  await screen.findByText("关注行业动态");
  expect(btn("核对安排").hasAttribute("disabled")).toBe(true);
  await user.type(screen.getByRole("textbox"), "开源项目");
  await click("根据补充修订");
  await screen.findByText("核对修订");
  expect(requests[1]).toMatchObject({ previous: { goal: "关注行业动态" }, replies: ["开源项目"] });
  await click("保留原稿");
  expect(screen.queryByText("重点 · 开源项目")).toBeNull();
  await click("根据补充修订");
  await screen.findByText("采用修订");
  await click("采用修订");
  expect(screen.getByText("重点 · 开源项目")).toBeTruthy();
  expect(btn("核对安排").hasAttribute("disabled")).toBe(true);
  expect(requests).toHaveLength(3);
  await click("保存草稿");
  expect(requests.at(-1)).toMatchObject({ action: "save", outline: revised.outline });
});
it("never accepts an incomplete stream or discards typed text on manual handoff", async () => {
  const { click, requests, manual } = open(stream());
  await click("给自己留言");
  await click("让 Mira 整理");
  await screen.findByText(/生成中断/);
  expect(screen.queryByText("核对安排")).toBeNull();
  await click("手动定时");
  expect(manual).toHaveBeenCalledWith("两分钟后提醒我带工牌和充电线。");
  expect(requests).toHaveLength(1);
});
it("allows cancelling a partial preview without adopting late output", async () => {
  let finish: () => void = () => {};
  const response = new Response(
    new ReadableStream({
      start(controller) {
        const send = (s: unknown) =>
          controller.enqueue(new TextEncoder().encode(JSON.stringify(s) + "\n"));
        send({ event: "preview", goal: "预览候选" });
        finish = () => {
          send({ event: "complete", plan: note, usage: { model: "local", input: 1, output: 1 } });
          controller.close();
        };
      },
    }),
  );
  const { click, requests } = open(response);
  await click("给自己留言");
  await click("让 Mira 整理");
  await screen.findByText("预览候选");
  await click("停止整理");
  finish();
  await screen.findByText("让 Mira 整理");
  expect(screen.queryByText("带工牌")).toBeNull();
  expect(requests).toHaveLength(1);
});

it("keeps discovery separate from acceptance and saves only the selected reader and explicit filter", async () => {
  const target = { appId: "example-news", serviceId: "news" };
  const { click, user, requests } = open(
    stream({
      ...note,
      outline: { ...note.outline, kind: "research", goal: "新闻清单", focus: "行业" },
    }),
    Response.json({
      services: [{ ...target, name: "观澜", appName: "示例", status: "available" }],
    }),
    Response.json({ stamp: "a".repeat(64), tools: ["guanlan_news_recent"] }),
  );
  await click("试收资料");
  await click("让 Mira 整理");
  await screen.findByText("选择已授权的服务");
  expect(requests).toHaveLength(1);
  expect(btn("核对安排").hasAttribute("disabled")).toBe(true);
  await click("选择已授权的服务");
  await click("观澜 · example-news");
  await click("采用 · 近期新闻 · example-news");
  await user.type(screen.getByLabelText("筛选词（可选）"), "开源");
  expect(requests.slice(1)).toEqual([null, target]);
  expect(btn("资料清单")).toHaveAttribute("aria-pressed", "true");
  await click("核对安排");
  await screen.findByText("确认并交代");
  expect(requests.at(-1)).toMatchObject({
    action: "save",
    outline: { selection: { ...target, tool: "guanlan_news_recent", query: "开源" } },
  });
  expect(requests.at(-1)).not.toHaveProperty("outline.deliverable");
  expect(btn("确认并交代").hasAttribute("disabled")).toBe(true);
});

it("keeps a user's explicit brief through research edits and removes it when switching back", async () => {
  const plan: Candidate = { ...note, outline: { ...note.outline, kind: "research", goal: "晨报" } };
  const target = { appId: "example-mail", serviceId: "mail" };
  const { click, user, requests } = open(
    stream(plan),
    Response.json({
      services: [{ ...target, name: "狐邮", appName: "邮件", status: "available" }],
    }),
    Response.json({ stamp: "b".repeat(64), tools: ["whoyou_mail_search"] }),
    stream({ ...plan, outline: { ...plan.outline, replies: ["项目"] } }),
  );
  await click("试收资料");
  await click("让 Mira 整理");
  await screen.findByText("选择已授权的服务");
  expect(screen.queryByRole("button", { name: "生成晨报" })).toBeNull();
  await click("选择已授权的服务");
  await click("狐邮 · example-mail");
  await click("采用 · 收件箱主题 · example-mail");
  await click("生成晨报");
  await user.type(screen.getByPlaceholderText("补充一句，或直接修改上方安排"), "项目");
  await click("根据补充修订");
  await click("采用修订");
  expect(btn("生成晨报")).toHaveAttribute("aria-pressed", "true");
  await click("核对安排");
  expect(
    await screen.findByText(/最多调用一次自托管模型.*无法成稿时交付资料清单/),
  ).toBeInTheDocument();
  expect(requests.at(-1)).toMatchObject({ outline: { deliverable: "brief", selection: target } });
  await click("返回修改");
  await click("资料清单");
  await click("保存草稿");
  expect(requests.at(-1)).not.toHaveProperty("outline.deliverable");
});

it("rejects a model-proposed brief and explains a budget refusal", async () => {
  const { click, requests } = open(
    stream({ ...note, outline: { ...note.outline, kind: "research", deliverable: "brief" } }),
    new Response(JSON.stringify({ event: "error", code: "limit" }) + "\n"),
  );
  await click("试收资料");
  await click("让 Mira 整理");
  await screen.findByText(/暂时无法确认结果/);
  expect(screen.queryByText("核对安排")).toBeNull();
  await click("让 Mira 整理");
  expect(await screen.findByText(/本月可用模型额度不足/)).toBeInTheDocument();
  expect(requests).toHaveLength(2);
});
