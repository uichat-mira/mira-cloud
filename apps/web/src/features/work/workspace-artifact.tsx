import { useState } from "react";
import { ArrowLeft, FileText, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { CreateWork } from "./night/create-work";
import { findPreviewTask, findPreviewRuns, type PreviewArtifact } from "./fixture-data";
import type { PreviewLink, ArtifactTopic } from "./workspace-routing";
import { WorkbenchHeader } from "./workspace-parts";

export function ArtifactDetail({
  artifact,
  view,
  to,
}: {
  artifact: PreviewArtifact;
  view: ArtifactTopic;
  to: PreviewLink;
}) {
  const source = findPreviewTask(artifact.taskId);
  const sourceRun = findPreviewRuns(artifact.taskId).find((run) => run.id === artifact.runId);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const reference =
    source && sourceRun && artifact.version
      ? {
          title: artifact.title,
          version: artifact.version,
          excerpt: `示例元数据 · ${artifact.type} · 来源《${source.title}》 · ${sourceRun.label}。仅引用这版的基本信息，未提供正文。`,
        }
      : null;

  return (
    <>
      <WorkbenchHeader
        eyebrow="Work / Artifact"
        title={artifact.title}
        summary={artifact.type + " · " + artifact.version + " · " + artifact.updated}
        action={
          reference && (
            <button
              type="button"
              className="workbench-primary-link workbench-reuse"
              aria-haspopup="dialog"
              onClick={() => setCreating(true)}
            >
              <Plus size={15} aria-hidden />
              基于这版再交代
            </button>
          )
        }
      />
      {creating && reference && (
        <CreateWork
          source={reference}
          close={() => setCreating(false)}
          created={(id) => navigate("/?job=" + encodeURIComponent(id))}
        />
      )}

      {view === "preview" ? (
        <section className="workbench-artifact-preview workspace-page-body" aria-label="成果预览">
          <div className="workbench-artifact-preview-mark">
            <FileText size={24} aria-hidden="true" />
          </div>
          <div>
            <small>示例成果 · 私人工作台</small>
            <h2>{artifact.title}</h2>
            <p>{reference?.excerpt ?? "来源或版本信息不完整，暂时无法引用这份成果。"}</p>
            <p className="workbench-artifact-context-links">
              <Link to={to("/artifacts/" + artifact.id + "?view=source")}>查看来源信息</Link>
              <span aria-hidden="true"> · </span>
              <Link to={to("/artifacts/" + artifact.id + "?view=versions")}>查看版本记录</Link>
            </p>
          </div>
        </section>
      ) : null}

      {view !== "preview" ? (
        <Link to={to("/artifacts/" + artifact.id)} className="workbench-inline-return">
          <ArrowLeft size={15} aria-hidden="true" /> 返回成果预览
        </Link>
      ) : null}

      {view === "source" ? (
        <section className="workbench-full-ledger workspace-page-body" aria-label="成果来源">
          <dl className="workbench-fact-list workbench-fact-list-wide">
            <div>
              <dt>来源工作</dt>
              <dd>
                {source ? <Link to={to("/tasks/" + source.id)}>{source.title}</Link> : "来源不可用"}
              </dd>
            </div>
            <div>
              <dt>来源运行</dt>
              <dd>{sourceRun ? sourceRun.label + " · " + sourceRun.summary : "未提供来源运行"}</dd>
            </div>
            <div>
              <dt>版本</dt>
              <dd>
                <Link to={to("/artifacts/" + artifact.id + "?view=versions")}>
                  {artifact.version} · 查看版本记录
                </Link>
              </dd>
            </div>
            <div>
              <dt>访问状态</dt>
              <dd>仅可读取示例元数据</dd>
            </div>
          </dl>
        </section>
      ) : null}

      {view === "versions" ? (
        <section className="workbench-full-ledger workspace-page-body" aria-label="成果版本">
          <div className="workbench-version-row">
            <span>{artifact.version}</span>
            <strong>当前示例版本</strong>
            <small>{artifact.updated}</small>
          </div>
          <p className="workbench-boundary-note">本轮只演示版本入口，不制造不存在的历史版本。</p>
          <p className="workbench-artifact-context-links">
            <Link to={to("/artifacts/" + artifact.id + "?view=source")}>查看成果来源</Link>
          </p>
        </section>
      ) : null}
    </>
  );
}
