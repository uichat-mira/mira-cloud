import { code } from "@streamdown/code";
import { createMathPlugin } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { memo } from "react";
import BasicMarkdown, { type BasicMarkdownProps } from "./content/BasicMarkdown";

export type MarkdownTextProps = BasicMarkdownProps & { features?: "full" | "basic" };

const latexMath = createMathPlugin({ singleDollarTextMath: true });
const fullPlugins = { code, math: latexMath, mermaid };

export default memo(function MarkdownText({ features = "full", ...rest }: MarkdownTextProps) {
  return features === "full" ? (
    <BasicMarkdown plugins={fullPlugins} {...rest} />
  ) : (
    <BasicMarkdown {...rest} />
  );
});
