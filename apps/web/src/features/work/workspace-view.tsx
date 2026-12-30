import "../workspace-shell/desk.css";
import "./night/jobs.css";
import "./work.css";
import { lazy, Suspense } from "react";
import { Cloud } from "lucide-react";
import { Link, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router";
import { MiraBrandLogo } from "../workspace-shell/mira-brand";
import { WorkspaceShellFrame } from "../workspace-shell/workspace-shell-frame";
import { PreviewDebugBall } from "../preview-debug/preview-debug-ball";
import { useDecisions } from "./decision-state";
import { parsePreviewScenario, type PreviewScenario } from "./fixture-data";
import { DetailPreview } from "./workspace-detail";
import { HomePage, PreviewList } from "./workspace-lists";
import { workspaceNavigation } from "./workspace-navigation";
import {
  detailRoute,
  getContextTitle,
  withPreviewParam,
  type PreviewLink,
} from "./workspace-routing";

export { default as DeskDetail } from "./workspace-detail";

const WorkspaceSystemRoutes = lazy(() => import("./workspace-system"));
const WorkPreviewDebugPanel = lazy(() => import("./work-preview-debug-panel"));
const DelegationPage = lazy(() => import("./delegation-page"));
const DelegationReviewLab = lazy(() => import("./delegation-review-lab"));

export function WorkspaceShell() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const pathname = location.pathname.replace(/\/+$/, "") || "/";
  const navigate = useNavigate();
  const scenario = parsePreviewScenario(params.get("scenario"));
  const to: PreviewLink = (path) =>
    scenario === "active" ? path : withPreviewParam(path, "scenario", scenario);
  const openDelegation = () =>
    navigate(to("/new"), { state: { returnTo: pathname + location.search } });

  const changeScenario = (next: PreviewScenario) => {
    const updated = new URLSearchParams(params);
    if (next === "active") updated.delete("scenario");
    else updated.set("scenario", next);
    setParams(updated);
  };

  const decisions = useDecisions(scenario === "active");

  const detail = detailRoute(pathname, params.get("view"), scenario);
  const contextTitle = getContextTitle(pathname, scenario, detail);
  const navigation = workspaceNavigation(pathname, to, openDelegation, decisions.tasks);
  const debug = !!detail || ["/", "/attention", "/tasks", "/artifacts"].includes(pathname);
  return (
    <WorkspaceShellFrame
      brand={
        <Link
          to={to("/")}
          className="workspace-brand-mark"
          aria-label="Mira Cloud"
          title="Mira Cloud"
        >
          <MiraBrandLogo />
        </Link>
      }
      mobileBrand={<MiraBrandLogo />}
      {...navigation}
      topbarLeading={
        <div className="flex min-w-0 items-center gap-2 text-sm text-text-secondary">
          <Cloud size={15} aria-hidden="true" />
          <span className="truncate">{navigation.sidebarTitle}</span>
          <span className="text-text-tertiary">/</span>
          <span className="truncate text-text-primary">{contextTitle}</span>
        </div>
      }
      mobileContextTitle={contextTitle}
    >
      {detail ? (
        <DetailPreview decisions={decisions} detail={detail} scenario={scenario} to={to} />
      ) : (
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                decisions={decisions}
                scenario={scenario}
                to={to}
                onCreate={openDelegation}
              />
            }
          />
          {(["attention", "tasks", "artifacts"] as const).map((view) => (
            <Route
              key={view}
              path={"/" + view}
              element={
                <PreviewList
                  decisions={decisions}
                  view={view}
                  scenario={scenario}
                  to={to}
                  onCreate={openDelegation}
                />
              }
            />
          ))}
          <Route
            path="/new/review-lab"
            element={
              <Suspense fallback={<p className="workbench-inline-empty">正在准备批注实验…</p>}>
                <DelegationReviewLab />
              </Suspense>
            }
          />
          <Route
            path="/new/overnight"
            element={
              <Suspense fallback={<p className="workbench-inline-empty">正在打开晨报…</p>}>
                <DelegationPage key="night" night />
              </Suspense>
            }
          />
          <Route
            path="/new"
            element={
              <Suspense fallback={<p className="workbench-inline-empty">正在准备需求画布…</p>}>
                <DelegationPage />
              </Suspense>
            }
          />
          <Route
            path="*"
            element={
              <Suspense fallback={<p role="status">正在打开页面…</p>}>
                <WorkspaceSystemRoutes to={to} />
              </Suspense>
            }
          />
        </Routes>
      )}
      <PreviewDebugBall
        scope={debug ? "work-fixtures" : null}
        contextKey={pathname}
        title="工作原型调试"
      >
        {(close) => (
          <Suspense fallback={<p className="preview-debug-help">正在加载调试项…</p>}>
            <WorkPreviewDebugPanel scenario={scenario} onChange={changeScenario} onClose={close} />
          </Suspense>
        )}
      </PreviewDebugBall>
    </WorkspaceShellFrame>
  );
}
