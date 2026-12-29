import { lazy, Suspense } from "react";
import { useLocation, useSearchParams } from "react-router";
import { detailRoute } from "../features/work/workspace-routing";
import { DeskDetail, WorkspaceShell } from "../features/work/workspace-view";

export { WorkspaceShell };
const NightDesk = lazy(() => import("../features/work/night/desk"));

// The prototype has its own landing page. Existing workspaces, scenarios
// and the full review editor retain their normal routes and navigation.
export function PrototypeApp() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  if (params.has("scenario")) return <WorkspaceShell />;
  const detail =
    params.get("desk") === "1" ? detailRoute(pathname, params.get("view"), "active") : null;
  if (pathname !== "/" && !detail) return <WorkspaceShell />;
  return (
    <Suspense fallback={<p role="status">正在打开工作台…</p>}>
      {detail ? (
        <NightDesk
          key={pathname + ":" + detail.view}
          detail={{
            tab: detail.kind === "task" ? "work" : "library",
            content: <DeskDetail detail={detail} />,
          }}
        />
      ) : (
        <NightDesk />
      )}
    </Suspense>
  );
}
