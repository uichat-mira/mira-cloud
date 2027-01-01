// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { client, nextWake } from "../src/features/desk/client";
import { WorkDetail } from "../src/features/desk/detail";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const report = {
  status: "delivered",
  dueAt: 120000,
  deliveredAt: 120001,
  preparedAt: 95100,
  paused: false,
  reason: null,
  accepted: { at: 0, version: 1 },
  actions: [],
  checks: [3000, 63000].map((at) => ({ at, observedAt: at, result: "checked" })),
} as const;
const outline = {
  kind: "research",
  goal: "试收晨报",
  focus: "",
  question: "",
  replies: [],
  selection: {
    appId: "news",
    serviceId: "recent",
    tool: "guanlan_news_recent",
    stamp: "example",
    query: "",
  },
};
const base = {
  occurrence: "work-" + "a".repeat(36),
  version: 1,
  savedAt: 0,
  intent: "试收资料",
  sourceId: null,
  seen: true,
  history: [],
  timing: "soon",
  deadline: null,
};
const api = client("session", vi.fn());

it("uses distinct prepare times for old lists and opt-in briefs", async () => {
  const pending = { ...report, status: "scheduled", preparedAt: null, deliveredAt: null };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        items: [
          { ...base, outline, report: pending },
          { ...base, outline: { ...outline, deliverable: "brief" }, report: pending },
        ],
      }),
    ),
  );
  expect((await api.list(new AbortController().signal)).map(nextWake)).toEqual([115000, 85000]);
});

it.each(["written", "limit"] as const)(
  "shows report evidence and synthesis outcome %s",
  async (status) => {
    const written = status === "written";
    const summary = {
      ...report,
      synthesis: written
        ? { status, model: "本机示例", input: 115, output: 19, references: [1] }
        : { status },
    };
    const body = written ? "进展见 [1]" : "采集到 1 条资料";
    const findings = [
      {
        id: "1",
        title: "项目更新",
        detail: "<strong>原始内容</strong>",
        source: "示例",
        url: null,
        publishedAt: null,
        observedAt: 3010,
        change: "added",
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            items: [{ ...base, outline: { ...outline, deliverable: "brief" }, report: summary }],
          }),
        )
        .mockResolvedValueOnce(Response.json({ ...summary, body, findings })),
    );
    const [item] = await api.list(new AbortController().signal);
    if (!item) throw new Error("Expected saved brief");
    render(
      <MemoryRouter>
        <WorkDetail item={item} library api={api} refresh={vi.fn()} compose={vi.fn()} />
      </MemoryRouter>,
    );
    expect(await screen.findByText(body)).toBeInTheDocument();
    expect(screen.getByText(outline.goal)).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      written ? "私人晨报" : "资料清单",
    );
    expect(screen.getByText("[1] 项目更新")).toBeInTheDocument();
    expect(screen.getByText("<strong>原始内容</strong>")).toBeInTheDocument();
    expect(
      screen.getByText(written ? /输入 115 \/ 输出 19 tokens/ : /额度不足/),
    ).toBeInTheDocument();
  },
);
