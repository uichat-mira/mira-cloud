import "./night/desk.css";
import "./night/jobs.css";
import "./work.css";
import { lazy, Suspense } from "react";
import { ArrowLeft, CircleHelp, Cloud } from "lucide-react";
import { Link, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router";
import { ConnectionPanel } from "../connection/connection-panel";
import { GeneralSettingsPage } from "../settings/general-settings";
import { NotificationSettingsPage } from "../settings/notification-settings";
import {
  NotificationsInboxPage,
  NotificationDeliveriesPage,
} from "../notifications/notification-pages";
import { MiraBrandLogo } from "../workspace-shell/mira-brand";
import { WorkspaceShellFrame } from "../workspace-shell/workspace-shell-frame";
import { PreviewDebugBall } from "../preview-debug/preview-debug-ball";
import { useDecisions, type DecisionView } from "./decision-state";
import { parsePreviewScenario, type PreviewScenario } from "./fixture-data";
import { deskDetailPath } from "./night/links";
import { ArtifactDetail } from "./workspace-artifact";
import { TaskDetail } from "./workspace-task";
import { HomePage, PreviewList } from "./workspace-lists";
import { UnavailableWorkspace, WorkbenchHeader } from "./workspace-parts";
import { workspaceNavigation } from "./workspace-navigation";
import {
  detailRoute,
  getContextTitle,
  withPreviewParam,
  type DetailRoute,
  type PreviewLink,
} from "./workspace-routing";

function DetailPreview({
  detail,
  decisions,
  scenario,
  to,
}: {
  detail: DetailRoute;
  decisions: DecisionView;
  scenario: PreviewScenario;
  to: PreviewLink;
}) {
  if (scenario === "unavailable") return <UnavailableWorkspace to={to} />;
  if (scenario === "empty") {
    return (
      <div className="workbench-empty">
        <h1>这个情境还没有工作</h1>
        <p>当前正在预览首次使用的空账户，不包含任何示例任务或成果。</p>
        <Link to={to("/")} className="workbench-secondary-link">
          返回工作台
        </Link>
      </div>
    );
  }

  if (detail.kind === "task" && detail.task) {
    const task = decisions.tasks.find((item) => item.id === detail.task?.id);
    if (task) return <TaskDetail task={task} view={detail.view} to={to} />;
  }
  if (detail.kind === "artifact" && detail.artifact)
    return (
      <ArtifactDetail
        key={detail.artifact.id}
        artifact={detail.artifact}
        view={detail.view}
        to={to}
      />
    );
  return (
    <div className="workbench-empty">
      <CircleHelp size={24} aria-hidden="true" />
      <h1>示例对象不存在</h1>
      <Link to={to("/")} className="workbench-secondary-link">
        返回工作台
      </Link>
    </div>
  );
}

export function DeskDetail({ detail }: { detail: DetailRoute }) {
  const decisions = useDecisions();
  return (
    <DetailPreview decisions={decisions} detail={detail} scenario="active" to={deskDetailPath} />
  );
}

const WorkPreviewDebugPanel = lazy(() => import("./work-preview-debug-panel"));
const DelegationPage = lazy(() => import("./delegation-page"));
const DelegationReviewLab = lazy(() => import("./delegation-review-lab"));

export function WorkspaceShell() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const scenario = parsePreviewScenario(params.get("scenario"));
  const to: PreviewLink = (path) =>
    scenario === "active" ? path : withPreviewParam(path, "scenario", scenario);
  const openDelegation = () =>
    navigate(to("/new"), { state: { returnTo: location.pathname + location.search } });

  const changeScenario = (next: PreviewScenario) => {
    const updated = new URLSearchParams(params);
    if (next === "active") updated.delete("scenario");
    else updated.set("scenario", next);
    setParams(updated);
  };

  const decisions = useDecisions(scenario === "active");

  const detail = detailRoute(location.pathname, params.get("view"), scenario);
  const contextTitle = getContextTitle(location.pathname, scenario, detail);
  const navigation = workspaceNavigation(location.pathname, to, openDelegation, decisions.tasks);
  const debug = !!detail || ["/", "/attention", "/tasks", "/artifacts"].includes(location.pathname);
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
          <Route path="/notifications" element={<NotificationsInboxPage />} />
          <Route path="/notifications/deliveries" element={<NotificationDeliveriesPage />} />
          <Route path="/settings/general" element={<GeneralSettingsPage />} />
          <Route path="/settings/notifications" element={<NotificationSettingsPage />} />
          <Route
            path="/diagnostics"
            element={
              <div className="workspace-page-body">
                <WorkbenchHeader
                  eyebrow="System"
                  title="连接诊断"
                  summary="只检查真实基础服务，不代表账号登录和 Agent 执行。"
                />
                <ConnectionPanel />
                <Link to={to("/")} className="workbench-secondary-link mt-5">
                  <ArrowLeft size={15} aria-hidden="true" /> 返回工作台
                </Link>
              </div>
            }
          />
          <Route
            path="*"
            element={
              <div className="workbench-empty">
                <CircleHelp size={24} aria-hidden="true" />
                <h1>没有找到这个页面</h1>
                <Link to={to("/")} className="workbench-secondary-link">
                  返回工作台
                </Link>
              </div>
            }
          />
        </Routes>
      )}
      <PreviewDebugBall
        scope={debug ? "work-fixtures" : null}
        contextKey={location.pathname}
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
