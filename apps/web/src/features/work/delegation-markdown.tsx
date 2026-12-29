import { lazy, Suspense, useState, type ReactNode } from "react";
import { loadBasicMarkdown } from "../../components/mira-design/content";

export const ReviewMarkdown = lazy(loadBasicMarkdown);

// A closed <details> hides its children but still mounts them. Defer both
// downloading the renderer and parsing earlier versions until first use.
export function ReviewDisclosure({
  className,
  summary,
  children,
}: {
  className: string;
  summary: string;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className={className}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>{summary}</summary>
      {opened && (
        <Suspense
          fallback={
            <p className="delegation-loading" role="status">
              正在载入正文…
            </p>
          }
        >
          {children}
        </Suspense>
      )}
    </details>
  );
}
