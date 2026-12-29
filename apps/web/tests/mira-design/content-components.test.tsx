// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CodeBlock } from "../../src/components/mira-design/index.ts";
import {
  loadBasicMarkdown,
  loadMarkdownEditor,
  loadMarkdownText,
} from "../../src/components/mira-design/content.ts";

describe("AGT-049 content component loading", () => {
  it("keeps CodeBlock in the light main component entry", () => {
    render(<CodeBlock>const answer = 42;</CodeBlock>);
    expect(screen.getByText("const answer = 42;")).toBeInTheDocument();
  });

  it("loads MarkdownText through the explicit heavy-content boundary", async () => {
    const module = await loadMarkdownText();
    expect(module.default).toBeTypeOf("object");
  });

  it("renders basic markdown without a chat-runtime wrapper", async () => {
    const { default: MarkdownText } = await loadMarkdownText();
    render(<MarkdownText features="basic">{"**MiraDesign**"}</MarkdownText>);
    expect(await screen.findByText("MiraDesign")).toBeInTheDocument();
  });

  it("loads MarkdownEditor only through its explicit dynamic boundary", async () => {
    const module = await loadMarkdownEditor();
    expect(module.default).toBeTypeOf("function");
  });

  it("keeps emphasis and lists in the lightweight review renderer", async () => {
    const { default: BasicMarkdown } = await loadBasicMarkdown();
    render(<BasicMarkdown>{"**检查范围**\n\n- 开源工具\n- 开发者社区"}</BasicMarkdown>);
    expect(await screen.findByText("检查范围")).toHaveAttribute("data-streamdown", "strong");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
