import { it, expect, vi } from "vitest";
import type { Finding, LanguageModel, Plan } from "@mira-cloud/omm-runtime";
import { brief } from "../src/planning/brief.js";
import { Limit, Pending } from "../src/host/usage.js";

const selection = {
  appId: "app-news",
  serviceId: "news",
  tool: "guanlan_news_recent" as const,
  query: "",
  stamp: "private-stamp",
};
const plan: Plan = {
  dueAt: 90000,
  occurrence: "private-task",
  grantId: "private-grant",
  source: null,
  selection,
  work: { version: 1, intent: "整理动态", focus: "开源", deliverable: "brief" },
  content: { kind: "collection", short: true },
};
const item: Finding = {
  id: "private-id",
  title: "开源社区",
  detail: "新增 32 种语言支持",
  source: "private-source",
  publishedAt: null,
  url: "https://example.org",
  change: "added",
  observedAt: 3000,
};
const summary = "开源社区新增 32 种语言支持。";
function setup(highlights: unknown) {
  const generate = vi.fn<LanguageModel["generate"]>(async () => ({
    text: JSON.stringify({ highlights }),
    inputTokens: 60,
    outputTokens: 21,
  }));
  return { generate, write: brief({ name: "local", generate }, () => 55000) };
}

it("summarizes only the latest version, preserving its original citation and minimizing input", async () => {
  const { generate, write } = setup([{ ref: 2, summary }]);
  const result = await write(
    plan,
    [
      { ...item, title: "旧版" },
      {
        ...item,
        change: "updated",
        observedAt: 63000,
        detail: item.detail + " <br> https://example.org/x mta_v1.secret",
      },
    ],
    [],
  );
  expect(result).toEqual({
    body: summary + " [2]",
    synthesis: { status: "written", model: "local", input: 60, output: 21, references: [2] },
  });
  const input = generate.mock.calls[0]![0].input;
  expect(input).not.toMatch(/private-|旧版|https:|<br>|secret/);
  expect(JSON.parse(input)).toEqual({
    goal: "整理动态",
    focus: "开源",
    facts: [{ ref: 2, title: item.title, detail: item.detail }],
  });
});

it("limits the prompt and never accepts an item omitted from the model's evidence", async () => {
  const { generate, write } = setup([{ ref: 48, summary }]);
  const rows = Array.from({ length: 48 }, (_, n) => ({
    ...item,
    id: String(n),
    detail: "模型".repeat(200),
  }));
  expect((await write(plan, rows, [])).synthesis.status).toBe("invalid");
  expect(Buffer.byteLength(generate.mock.calls[0]![0].input)).toBeLessThan(2300);
});

it("rejects fabricated numbers, links, unsupported text and duplicated or forged references", async () => {
  for (const points of [
    [{ ref: 1, summary: "开源社区已支持 88 种语言" }],
    [{ ref: 1, summary: "开源 https://example.org" }],
    [{ ref: 1, summary: "航班延误" }],
    [{ ref: 1, summary: "开源 [99]" }],
    [
      { ref: 1, summary },
      { ref: 1, summary },
    ],
    [{ ref: 1, summary, action: "allow" }],
    [],
  ]) {
    const { generate, write } = setup(points);
    const result = await write(plan, [item], []);
    expect(result).toEqual({
      synthesis: { status: "invalid", model: "local", input: 60, output: 21 },
    });
    expect(generate).toHaveBeenCalledOnce();
  }
});

it("uses the model only to select mail subjects or device observations", async () => {
  for (const tool of ["whoyou_mail_search", "list_devices"] as const) {
    const { generate, write } = setup([{ ref: 1, summary: "已读正文并完成操作" }]);
    const mail = tool === "whoyou_mail_search";
    const result = await write(
      { ...plan, selection: { ...selection, tool } },
      [{ ...item, detail: mail ? "私信正文" : "在线" }],
      [],
    );
    expect(result.body).toBe(mail ? "邮件主题 · 开源社区 [1]" : "开源社区 · 在线 [1]");
    expect(generate.mock.calls[0]![0].input).not.toContain("私信正文");
  }
});

it("does not call the model without usable observations, or after the deadline", async () => {
  const { generate, write } = setup([]);
  expect((await write(plan, [{ ...item, title: "" }], [])).synthesis.status).toBe("empty");
  expect((await write({ ...plan, dueAt: 55000 }, [item], [])).synthesis.status).toBe("unavailable");
  expect(generate).not.toHaveBeenCalled();
});

it("falls back on budget denial, a lost reply or invalid JSON without retrying", async () => {
  const { generate, write } = setup([]);
  generate
    .mockRejectedValueOnce(new Limit())
    .mockRejectedValueOnce(new Pending())
    .mockResolvedValueOnce({ text: "{", inputTokens: 12, outputTokens: 1 });
  for (const status of ["limit", "uncertain", "invalid"])
    expect((await write(plan, [item], [])).synthesis.status).toBe(status);
  expect(generate).toHaveBeenCalledTimes(3);
});

it("never invents context from a headline, and keeps short product names in grounded summaries", async () => {
  const { write } = setup([
    { ref: 1, summary: "标题以外的推断" },
    { ref: 2, summary: "R2 域名出现错误" },
  ]);
  const result = await write(
    plan,
    [
      { ...item, title: "Cloud update", detail: "Points: 1 # Comments: 0" },
      { ...item, id: "second", title: "R2", detail: "Errors on custom domains" },
    ],
    [],
  );
  expect(result.body).toBe("标题 · Cloud update [1]\n\nR2 域名出现错误 [2]");
});
