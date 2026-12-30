// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EditorView } from "@milkdown/kit/prose/view";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import DelegationReviewDocument from "../src/features/work/delegation-review-document";
import { PrototypeApp } from "../src/pages/workspace";
import { nightDraftKey, overnightPath } from "../src/features/work/overnight-plan";
import {
  createDelegationDraft,
  MAX_DOCUMENT_LENGTH,
} from "../src/features/work/delegation-document";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

it.each([
  "- 第一项\n- 第二项",
  "- 第一项\n\n- 第二项",
  "1. 第一项\n2. 第二项",
  "- [ ] 第一项\n- [x] 第二项",
])("round-trips review lists through the real schema: %s", async (markdown) => {
  const ready = vi.fn<(view: EditorView | null) => void>();
  render(
    <DelegationReviewDocument
      markdown={markdown}
      editable={false}
      anchors={[]}
      version={{ stage: 0, revision: 1 }}
      onReady={ready}
      onChange={vi.fn()}
      onSelection={vi.fn()}
      onSelectionCleared={vi.fn()}
      onOpenAnchor={vi.fn()}
      onAnchorsChange={vi.fn()}
    />,
  );
  await waitFor(() => expect(ready).toHaveBeenCalled());
  const { doc, schema } = ready.mock.calls[0]![0]!.state;
  const restored = schema.nodeFromJSON(doc.toJSON());
  restored.check();
  expect(restored.eq(doc)).toBe(true);
  expect(document.querySelectorAll(".ProseMirror li")).toHaveLength(2);
});

async function openReview(path = overnightPath) {
  const page = render(
    <MemoryRouter initialEntries={[path]}>
      <PrototypeApp />
    </MemoryRouter>,
  );
  // The workspace shell and the review route are separate lazy boundaries.
  await act(() => vi.dynamicImportSettled());
  await screen.findByRole("main");
  await act(() => vi.dynamicImportSettled());
  return page;
}

it("keeps the last list edit when Done is pressed before the listener debounce and the page reopens", async () => {
  const draft = createDelegationDraft("overnight");
  draft.stages[0].markdown = "- 第一项\n- 第二项";
  sessionStorage.setItem(nightDraftKey, JSON.stringify(draft));
  const page = await openReview();
  fireEvent.click(await screen.findByRole("button", { name: "修改正文" }));
  const item = await waitFor(() => {
    const p = page.container.querySelector('.ProseMirror[contenteditable="true"] li p');
    if (!p) throw new Error("Waiting for the editable list");
    return p;
  });
  item.textContent = "刚刚修改的第一项";
  await Promise.resolve();
  fireEvent.click(screen.getByRole("button", { name: "完成编辑" }));
  page.unmount();
  expect(sessionStorage.getItem(nightDraftKey)).toContain("刚刚修改的第一项");
  await openReview(overnightPath + "/");
  expect((await screen.findByText("刚刚修改的第一项")).closest("li")).not.toBeNull();
  expect(screen.getByText("第二项").closest("li")).not.toBeNull();
});

it("keeps an oversized edit open until the document fits again", async () => {
  const draft = createDelegationDraft("overnight");
  const original = JSON.stringify(draft);
  sessionStorage.setItem(nightDraftKey, original);
  const page = await openReview();
  fireEvent.click(await screen.findByRole("button", { name: "修改正文" }));
  const paragraph = await waitFor(() => {
    const p = page.container.querySelector('.ProseMirror[contenteditable="true"] p');
    if (!p) throw new Error("Waiting for the editable paragraph");
    return p;
  });
  paragraph.textContent = "长".repeat(MAX_DOCUMENT_LENGTH + 1);
  await Promise.resolve();
  fireEvent.click(screen.getByRole("button", { name: "完成编辑" }));
  expect(screen.getByText(/正文超过/)).toBeInTheDocument();
  expect(sessionStorage.getItem(nightDraftKey)).toBe(original);
  paragraph.textContent = "只读公开来源";
  await Promise.resolve();
  fireEvent.click(screen.getByRole("button", { name: "完成编辑" }));
  expect(screen.queryByText(/正文超过/)).toBeNull();
  expect(sessionStorage.getItem(nightDraftKey)).toContain("只读公开来源");
});
