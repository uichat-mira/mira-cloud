import { ArrowLeft, Clock3, FileText } from "lucide-react";
import { Link } from "react-router";
import ExpandableSection from "../../components/mira-design/ExpandableSection";
import { TaskDecision } from "./decision-panel";
import type { DecisionTask } from "./decision-state";
import {
  findPreviewAttentions,
  findPreviewRuns,
  findPreviewArtifacts,
  type PreviewArtifact,
  type PreviewTask,
  type PreviewRun,
} from "./fixture-data";
import type { PreviewLink, TaskTopic } from "./workspace-routing";
import {
  taskStatus,
  runLabels,
  TaskStatus,
  RunStatus,
  WorkbenchHeader,
  ArtifactLedger,
} from "./workspace-parts";

function TaskRunRow({
  run,
  task,
  artifacts,
  to,
}: {
  run: PreviewRun;
  task: PreviewTask;
  artifacts: readonly PreviewArtifact[];
  to: PreviewLink;
}) {
  const outputs = artifacts.filter((artifact) => artifact.runId === run.id);
  return (
    <details className="workbench-execution-details">
      <summary className="workbench-run-row cursor-pointer">
        <div>
          <strong>{run.label}</strong>
          <RunStatus status={run.status} />
        </div>
        <p>{run.summary}</p>
        <small>
          {run.updated} · <span className="show-run">查看记录</span>
          <span className="hide-run">收起记录</span>
        </small>
      </summary>
      <div className="workbench-execution">
        <p>执行位置 · {task.location}</p>
        <p>执行编号 · {run.id}</p>
        {outputs.length ? (
          outputs.map((artifact) => (
            <Link key={artifact.id} to={to("/artifacts/" + artifact.id)}>
              本次成果 · {artifact.title} {artifact.version}
            </Link>
          ))
        ) : (
          <span>本次没有关联成果。</span>
        )}
      </div>
    </details>
  );
}

function TaskProgressFeed({
  runs,
  artifacts,
  to,
  limit,
}: {
  runs: readonly PreviewRun[];
  artifacts: readonly PreviewArtifact[];
  to: PreviewLink;
  limit?: number;
}) {
  const items = [
    ...runs.map((run, index) => ({
      id: "run:" + run.id,
      rank: index * 2,
      icon: <Clock3 size={14} aria-hidden="true" />,
      time: run.updated,
      meta: run.label + " · " + runLabels[run.status],
      content: <span>{run.summary}</span>,
    })),
    ...artifacts.map((artifact, index) => ({
      id: "artifact:" + artifact.id,
      rank: index * 2 + 1,
      icon: <FileText size={14} aria-hidden="true" />,
      time: artifact.updated,
      meta: "留下成果 · " + artifact.version,
      content: <Link to={to("/artifacts/" + artifact.id)}>{artifact.title}</Link>,
    })),
  ]
    .sort((left, right) => left.rank - right.rank)
    .slice(0, limit);

  if (items.length === 0) {
    return <p className="workbench-inline-empty">这项工作还没有可展示的进展。</p>;
  }

  return (
    <div className="workbench-progress-list">
      {items.map((item) => (
        <div key={item.id} className="workbench-progress-row">
          <span className="workbench-progress-icon">{item.icon}</span>
          <div className="workbench-progress-copy">
            <div>
              <strong>{item.meta}</strong>
              <small>{item.time}</small>
            </div>
            <p>{item.content}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function TaskOverview({
  task,
  runs,
  artifacts,
  to,
}: {
  task: DecisionTask;
  runs: readonly PreviewRun[];
  artifacts: readonly PreviewArtifact[];
  to: PreviewLink;
}) {
  return (
    <div className="workbench-task-overview workspace-page-body">
      {findPreviewAttentions(task.id).map((attention) => (
        <TaskDecision key={attention.id} attention={attention} receipt={task.receipt} />
      ))}
      <section className="workbench-task-now" aria-label="当前状态与下一步">
        <div className="workbench-task-now-main">
          <div className="workbench-zone-heading">
            <span>现在</span>
            <TaskStatus status={task.status} />
          </div>
          <p className="workbench-next-step">{task.description}</p>
          <div className="workbench-task-next">
            <small>下一步</small>
            <strong>{task.next}</strong>
            <span>演示状态，不会启动后台执行。</span>
          </div>
        </div>

        <dl className="workbench-fact-list workbench-task-facts">
          <div>
            <dt>状态</dt>
            <dd>
              {task.status === "requested" && "已交代 · "}
              {taskStatus[task.status].label}
            </dd>
          </div>
          <div>
            <dt>执行位置</dt>
            <dd>{task.location}</dd>
          </div>
          <div>
            <dt>最近更新</dt>
            <dd>{task.update}</dd>
          </div>
        </dl>
      </section>

      <section className="workbench-task-section" aria-label="近期进展">
        <div className="workbench-zone-heading">
          <span>近期进展</span>
          <Link to={to("/tasks/" + task.id + "?view=progress")}>查看全部</Link>
        </div>
        <TaskProgressFeed runs={runs} artifacts={artifacts} to={to} limit={3} />
      </section>

      {artifacts.length > 0 ? (
        <section className="workbench-task-section" aria-label="相关成果">
          <div className="workbench-zone-heading">
            <span>相关成果</span>
            <Link to={to("/tasks/" + task.id + "?view=artifacts")}>全部成果</Link>
          </div>
          <ArtifactLedger artifacts={artifacts} to={to} />
        </section>
      ) : null}
    </div>
  );
}

function TaskProgress({
  task,
  runs,
  artifacts,
  to,
}: {
  task: PreviewTask;
  runs: readonly PreviewRun[];
  artifacts: readonly PreviewArtifact[];
  to: PreviewLink;
}) {
  return (
    <div className="workbench-task-progress workspace-page-body">
      <section aria-label={task.title + " 的进展"}>
        <div className="workbench-zone-heading">
          <span>工作进展</span>
          <small>演示记录 · 含执行与成果</small>
        </div>
        <TaskProgressFeed runs={runs} artifacts={artifacts} to={to} />
      </section>

      {runs.length > 0 ? (
        <ExpandableSection
          collapsedLabel={"查看执行详情（" + runs.length + " 次）"}
          expandedLabel="收起执行详情"
          className="workbench-run-details"
          contentClassName="pt-3"
        >
          <div className="workbench-run-list">
            {runs.map((run) => (
              <TaskRunRow key={run.id} run={run} task={task} artifacts={artifacts} to={to} />
            ))}
          </div>
          <p className="workbench-boundary-note">
            展开任意一次执行，查看执行位置、编号和这次产生的成果。
          </p>
        </ExpandableSection>
      ) : null}
    </div>
  );
}

export function TaskDetail({
  task,
  view,
  to,
}: {
  task: DecisionTask;
  view: TaskTopic;
  to: PreviewLink;
}) {
  const runs = findPreviewRuns(task.id);
  const artifacts = findPreviewArtifacts(task.id);

  return (
    <>
      <WorkbenchHeader
        eyebrow="Work / Task"
        title={task.title}
        summary={task.description}
        action={<TaskStatus status={task.status} />}
      />

      {view !== "overview" ? (
        <Link to={to("/tasks/" + task.id)} className="workbench-inline-return">
          <ArrowLeft size={15} aria-hidden="true" /> 返回工作概览
        </Link>
      ) : null}

      {view === "overview" ? (
        <TaskOverview task={task} runs={runs} artifacts={artifacts} to={to} />
      ) : null}

      {view === "progress" ? (
        <TaskProgress task={task} runs={runs} artifacts={artifacts} to={to} />
      ) : null}

      {view === "artifacts" ? (
        <section
          className="workbench-full-ledger workspace-page-body"
          aria-label={task.title + " 的成果"}
        >
          <ArtifactLedger artifacts={artifacts} to={to} />
        </section>
      ) : null}
    </>
  );
}
