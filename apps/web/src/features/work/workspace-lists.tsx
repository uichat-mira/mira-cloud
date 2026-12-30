import { ArrowRight, FileText, Plus, Sparkles } from "lucide-react";
import { Link } from "react-router";
import { JobLinks } from "./night/job-links";
import { type DecisionView, decisionError } from "./decision-state";
import { OvernightLink, overnightSummary, type NightSummary } from "./overnight-link";
import { loadJobList } from "./night/jobs";
import { CockpitDashboard, type CockpitWidget } from "./cockpit-dashboard";
import { SchedulePreview } from "./schedule-preview";
import {
  findPreviewArtifacts,
  findPreviewRuns,
  findPreviewTask,
  previewArtifacts,
  type PreviewAttention,
  type PreviewTask,
  type PreviewScenario,
} from "./fixture-data";
import type { PreviewLink } from "./workspace-routing";
import {
  TaskStatus,
  RunStatus,
  WorkbenchHeader,
  ArtifactLedger,
  UnavailableWorkspace,
} from "./workspace-parts";

function EmptyWorkspace({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="workbench-empty">
      <span className="workbench-empty-icon">
        <Sparkles size={24} aria-hidden="true" />
      </span>
      <h1>从第一件工作开始</h1>
      <p>交代过的工作会在这里持续积累，未来的进展、决定和成果都会留在同一个上下文里。</p>
      <button type="button" className="workbench-primary-link" onClick={onCreate}>
        <Plus size={15} aria-hidden="true" />
        交代第一件工作
      </button>
      <small>演示空态，暂未连接真实工作服务</small>
    </div>
  );
}

function WorkRow({ task, to }: { task: PreviewTask; to: PreviewLink }) {
  const artifacts = findPreviewArtifacts(task.id);
  const runs = findPreviewRuns(task.id);
  const activeRun = runs.find((run) => run.status === "running");
  const statusClass =
    task.status === "running"
      ? "workbench-work-row-running"
      : task.status === "requested"
        ? "workbench-work-row-requested"
        : "workbench-work-row-waiting-input";

  return (
    <article className={"workbench-work-row " + statusClass}>
      <div className="workbench-work-main">
        <div className="workbench-work-kicker">
          <TaskStatus status={task.status} />
          <span>{task.location}</span>
          <span>{task.update}</span>
        </div>
        <Link to={to("/tasks/" + task.id)} className="workbench-work-title">
          {task.title}
        </Link>
        <p>{task.description}</p>
        {artifacts.length > 0 ? (
          <div className="workbench-work-artifacts" aria-label={task.title + " 的成果"}>
            {artifacts.map((artifact) => (
              <Link key={artifact.id} to={to("/artifacts/" + artifact.id)}>
                <FileText size={12} aria-hidden="true" />
                {artifact.title}
              </Link>
            ))}
          </div>
        ) : null}
      </div>
      <div className="workbench-work-side">
        {activeRun ? <RunStatus status={activeRun.status} /> : null}
        <Link to={to("/tasks/" + task.id)} className="workbench-row-link">
          查看工作 <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}

function AttentionRow({ attention, to }: { attention: PreviewAttention; to: PreviewLink }) {
  const source = findPreviewTask(attention.taskId);
  return (
    <Link to={to("/tasks/" + attention.taskId)} className="workbench-attention-row">
      <div className="workbench-attention-meta">
        <span className={attention.tone === "warning" ? "is-warning" : ""}>{attention.hint}</span>
        <span>Fixture</span>
      </div>
      <h3>{attention.title}</h3>
      <p>{attention.context}</p>
      <div className="workbench-attention-source">
        <span>{source?.title ?? "来源工作不可用"}</span>
        <ArrowRight size={14} aria-hidden="true" />
      </div>
    </Link>
  );
}

function WorkStack({ tasks, to }: { tasks: readonly PreviewTask[]; to: PreviewLink }) {
  return (
    <div className="workbench-work-stack">
      {tasks.map((task) => (
        <WorkRow key={task.id} task={task} to={to} />
      ))}
    </div>
  );
}

function AttentionQueue({
  items,
  night,
  to,
}: {
  items: readonly PreviewAttention[] | null;
  night: NightSummary;
  to: PreviewLink;
}) {
  if (items?.length === 0 && night && !night.pending) {
    return <p className="workbench-inline-empty">当前没有需要你处理的事项。</p>;
  }
  return (
    <div className="workbench-attention-list">
      <OvernightLink info={night} view="attention" />
      {!items && <p role="alert">{decisionError}</p>}
      {items?.map((attention) => (
        <AttentionRow key={attention.id} attention={attention} to={to} />
      ))}
    </div>
  );
}

export function HomePage({
  scenario,
  decisions,
  to,
  onCreate,
}: {
  scenario: PreviewScenario;
  decisions: DecisionView;
  to: PreviewLink;
  onCreate: () => void;
}) {
  if (scenario === "unavailable") return <UnavailableWorkspace to={to} />;

  const jobs = scenario === "active" ? loadJobList() : null;
  const { tasks, pending } = decisions;
  const night = scenario === "active" ? overnightSummary() : null;
  const attentionCount = pending && night ? pending.length + Number(night.pending) : null;
  const total = jobs && night ? tasks.length + jobs.length + Number(night.work) : null;
  const summary =
    attentionCount !== null && total !== null
      ? `有 ${attentionCount} 件事需要你处理，${total} 件工作在手边。`
      : "部分工作记录暂时无法读取，以下只展示可用内容。";
  const widgets: CockpitWidget[] = [
    {
      id: "attention",
      title: "需要你关注",
      action: (
        <Link to={to("/attention")}>
          全部待处理{attentionCount !== null && ` · ${attentionCount} 项`}
        </Link>
      ),
      content: <AttentionQueue items={pending} night={night} to={to} />,
    },
    {
      id: "schedule",
      title: "未来七天",
      content: <SchedulePreview to={to} />,
    },
    {
      id: "managed",
      title: "持续中的工作",
      action: <Link to={to("/tasks")}>全部工作</Link>,
      content: <WorkStack tasks={decisions.tasks} to={to} />,
    },
    {
      id: "artifacts",
      title: "最近交付",
      action: <Link to={to("/artifacts")}>全部成果</Link>,
      content: <ArtifactLedger artifacts={previewArtifacts} to={to} />,
    },
  ];

  return (
    <>
      <WorkbenchHeader
        eyebrow="Work / Overview"
        title="工作台"
        summary={scenario === "empty" ? "还没有交代过工作，从第一件开始。" : summary}
      />
      {scenario === "active" && (
        <div className="workbench-local-links">
          {night && !night.pending && <OvernightLink info={night} />}
          <JobLinks jobs={jobs} />
        </div>
      )}
      {scenario === "empty" ? (
        <EmptyWorkspace onCreate={onCreate} />
      ) : (
        <CockpitDashboard widgets={widgets} onCreate={onCreate} />
      )}
    </>
  );
}

type ListView = "attention" | "tasks" | "artifacts";

export function PreviewList({
  view,
  scenario,
  decisions,
  to,
  onCreate,
}: {
  view: ListView;
  scenario: PreviewScenario;
  decisions: DecisionView;
  to: PreviewLink;
  onCreate: () => void;
}) {
  if (scenario === "unavailable") return <UnavailableWorkspace to={to} />;

  const headings = {
    attention: ["Work / Attention", "待处理", "需要你决定、补充或核对的事情。"],
    tasks: ["Work / All", "全部工作", "工作目标是主对象；运行记录留在工作内部。"],
    artifacts: ["Work / Artifacts", "成果", "独立查找成果，同时保留它来自哪项工作。"],
  } as const;
  const [eyebrow, title, summary] = headings[view];
  const night = scenario === "active" ? overnightSummary() : null;

  return (
    <>
      <WorkbenchHeader eyebrow={eyebrow} title={title} summary={summary} />
      {scenario === "active" && view !== "attention" && (
        <div className="workbench-local-links">
          <OvernightLink info={night} view={view} />
          <JobLinks jobs={loadJobList()} view={view} />
        </div>
      )}
      {scenario === "empty" ? (
        <EmptyWorkspace onCreate={onCreate} />
      ) : view === "attention" ? (
        <section className="workbench-full-ledger workspace-page-body" aria-label="待处理列表">
          <AttentionQueue items={decisions.pending} night={night} to={to} />
        </section>
      ) : view === "tasks" ? (
        <section className="workbench-full-ledger workspace-page-body" aria-label="全部工作列表">
          <WorkStack tasks={decisions.tasks} to={to} />
        </section>
      ) : (
        <section className="workbench-full-ledger workspace-page-body" aria-label="成果列表">
          <ArtifactLedger artifacts={previewArtifacts} to={to} />
        </section>
      )}
    </>
  );
}
