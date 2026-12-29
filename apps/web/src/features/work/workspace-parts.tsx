import { ArrowRight, CheckCircle2, FileText, WifiOff } from "lucide-react";
import { Link } from "react-router";
import { Badge, type BadgeVariant } from "../../components/mira-design/index.ts";
import {
  findPreviewTask,
  type PreviewArtifact,
  type PreviewTask,
  type PreviewRun,
} from "./fixture-data";
import type { PreviewLink } from "./workspace-routing";

export const taskStatus = {
  running: { short: "进行中", label: "正在进行", variant: "primary" },
  requested: { short: "等待开始", label: "等待开始", variant: "neutral" },
  waiting_input: { short: "待补充", label: "等待补充材料", variant: "warning" },
} satisfies Record<PreviewTask["status"], { short: string; label: string; variant: BadgeVariant }>;
export const runLabels = {
  running: "正在进行",
  requested: "等待开始",
  completed: "本次执行完成",
} satisfies Record<PreviewRun["status"], string>;

export function TaskStatus({ status }: { status: PreviewTask["status"] }) {
  const { variant, label } = taskStatus[status];
  return <Badge variant={variant}>{label}</Badge>;
}

export function RunStatus({ status }: { status: PreviewRun["status"] }) {
  return (
    <span
      className={
        status === "running"
          ? "workbench-run-state workbench-run-state-running"
          : "workbench-run-state"
      }
    >
      {status === "completed" ? (
        <CheckCircle2 size={13} aria-hidden="true" />
      ) : (
        <span aria-hidden="true" />
      )}
      {status === "requested" && "已交代 · "}
      {runLabels[status]}
    </span>
  );
}

export function UnavailableWorkspace({ to }: { to: PreviewLink }) {
  return (
    <div className="workbench-empty workbench-unavailable">
      <span className="workbench-empty-icon">
        <WifiOff size={22} aria-hidden="true" />
      </span>
      <h1>工作数据暂时无法更新</h1>
      <p>
        当前状态未知，不代表没有工作，也不代表执行已完成。这是来源不可达情境，不会访问生产任务服务。
      </p>
      <Link to={to("/diagnostics")} className="workbench-secondary-link">
        查看连接诊断 <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </div>
  );
}

function ArtifactRow({ artifact, to }: { artifact: PreviewArtifact; to: PreviewLink }) {
  const source = findPreviewTask(artifact.taskId);
  return (
    <Link to={to("/artifacts/" + artifact.id)} className="workbench-artifact-row">
      <span className="workbench-artifact-icon">
        <FileText size={17} aria-hidden="true" />
      </span>
      <span className="workbench-artifact-copy">
        <strong>{artifact.title}</strong>
        <small>
          {artifact.type} · {artifact.version} · 来源：{source?.title ?? "未知"}
        </small>
      </span>
      <span className="workbench-artifact-time">{artifact.updated}</span>
      <ArrowRight size={15} aria-hidden="true" />
    </Link>
  );
}

export function ArtifactLedger({
  artifacts,
  to,
}: {
  artifacts: readonly PreviewArtifact[];
  to: PreviewLink;
}) {
  if (artifacts.length === 0) {
    return <p className="workbench-inline-empty">当前没有可访问的示例成果。</p>;
  }
  return (
    <div className="workbench-artifact-ledger">
      {artifacts.map((artifact) => (
        <ArtifactRow key={artifact.id} artifact={artifact} to={to} />
      ))}
    </div>
  );
}

export function WorkbenchHeader({
  eyebrow,
  title,
  summary,
  action,
}: {
  eyebrow: string;
  title: string;
  summary: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="workbench-page-header">
      <div>
        <p>{eyebrow}</p>
        <h1>{title}</h1>
        <span>{summary}</span>
      </div>
      {action ? <div>{action}</div> : null}
    </header>
  );
}
