import "./work.css";
import "../workspace-shell/workspace-shell.css";
import { CircleHelp } from "lucide-react";
import { Link } from "react-router";
import { useDecisions, type DecisionView } from "./decision-state";
import type { PreviewScenario } from "./fixture-data";
import { deskDetailPath } from "./night/links";
import { ArtifactDetail } from "./workspace-artifact";
import { TaskDetail } from "./workspace-task";
import { UnavailableWorkspace } from "./workspace-parts";
import type { DetailRoute, PreviewLink } from "./workspace-routing";

export function DetailPreview({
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

export default function DeskDetail({ detail }: { detail: DetailRoute }) {
  const decisions = useDecisions();
  return (
    <DetailPreview decisions={decisions} detail={detail} scenario="active" to={deskDetailPath} />
  );
}
