import { lazy, Suspense } from "react";
import { useLocation, useSearchParams } from "react-router";
import { WorkspaceShell } from "../features/work/workspace-view";

export { WorkspaceShell };
const NightDesk = lazy(() => import("../features/work/night/desk"));

// The prototype has its own landing page. Existing workspaces, scenarios
// and the full review editor retain their normal routes and navigation.
export function PrototypeApp() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  if (pathname !== "/" || params.has("scenario")) return <WorkspaceShell />;
  return (
    <Suspense fallback={<p role="status">正在打开工作台…</p>}>
      <NightDesk />
    </Suspense>
  );
}
