import { memo, type ComponentProps } from "react";
import { Streamdown } from "streamdown";

export type BasicMarkdownProps = Omit<ComponentProps<typeof Streamdown>, "children"> & {
  children?: string;
};

const defaultMarkdownClassName =
  "min-w-0 w-full max-w-none break-words [overflow-wrap:anywhere] text-text-primary [&_*]:border-cloudy-4/70 " +
  "[&_a]:text-text-primary [&_a]:underline [&_a]:decoration-cloudy-5 [&_a]:underline-offset-4 " +
  "[&_p]:leading-7 [&_p]:text-text-primary " +
  "[&_li]:text-text-primary [&_blockquote]:text-text-secondary";

const basicPlugins = {};

// Keep the shared markup and typography independent of optional content plugins.
export default memo(function BasicMarkdown({
  children = "",
  className,
  plugins = basicPlugins,
  ...rest
}: BasicMarkdownProps) {
  return (
    <Streamdown
      plugins={plugins}
      className={className ? `${defaultMarkdownClassName} ${className}` : defaultMarkdownClassName}
      {...rest}
    >
      {children}
    </Streamdown>
  );
});
