import { lazy, Suspense } from "react";
import { useLocation, useSearchParams } from "react-router";
import NightDesk from "../features/work/night/desk";
import { detailRoute } from "../features/work/workspace-routing";

const DeskDetail = lazy(() => import("../features/work/workspace-detail"));
const FullWorkspace = lazy(() =>
  import("../features/work/workspace-view").then(({ WorkspaceShell }) => ({
    default: WorkspaceShell,
  })),
);

export function WorkspaceShell() {
  return (
    <Suspense fallback={<p role="status">正在打开工作空间…</p>}>
      <FullWorkspace />
    </Suspense>
  );
}

// The desk is the primary entry. A compact detail shares the original content
// without loading the full workspace navigation, settings or diagnostics.
export function PrototypeApp() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  if (params.has("scenario")) return <WorkspaceShell />;
  if (pathname === "/") return <NightDesk />;
  const detail =
    params.get("desk") === "1" ? detailRoute(pathname, params.get("view"), "active") : null;
  if (!detail) return <WorkspaceShell />;
  return (
    <NightDesk
      key={pathname + ":" + detail.view}
      detail={{
        tab: detail.kind === "task" ? "work" : "library",
        content: (
          <Suspense fallback={<p role="status">正在打开详情…</p>}>
            <DeskDetail detail={detail} />
          </Suspense>
        ),
      }}
    />
  );
}
