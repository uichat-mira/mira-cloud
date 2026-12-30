import { useState } from "react";
import { ArrowLeft, Bookmark, BookOpen, Clock3 } from "lucide-react";
import { Button } from "../../../components/mira-design/Button";
import { ModalShell } from "../../../components/mira-design/Modal";
import { jobStatus, type Job, type JobAction, type Source } from "./jobs";

type Props = {
  job: Job;
  back: () => void;
  update: (action: JobAction) => void;
  follow: (source: Source) => void;
  library: boolean;
};

export function JobDetail({ job, back, update, follow, library }: Props) {
  const [confirm, setConfirm] = useState(false);
  const [revision, setRevision] = useState<string>();
  const output = job.outputs.find((o) => o.version === revision) ?? job.outputs.at(-1);
  const done = job.state === "done" || job.state === "ended";
  const running = job.state === "running";
  const paused = job.state === "paused";
  return (
    <article className="desk-page job-detail">
      <div className="desk-row desk-sub">
        <button className="desk-tool" onClick={back}>
          <ArrowLeft />
          {library ? "我的成果" : "我的委托"}
        </button>
        {output && (
          <button
            className="desk-tool"
            aria-pressed={job.bookmarked}
            onClick={() => update("bookmark")}
          >
            <Bookmark />
            {job.bookmarked ? "已收藏" : "收藏"}
          </button>
        )}
      </div>
      <div className="desk-kicker">
        <Clock3 />
        {jobStatus[job.state]}
      </div>
      <h1>{job.title}</h1>
      {job.title !== job.intent && <p>{job.intent}</p>}
      <div className="job-terms">
        {job.source && (
          <details>
            <summary>
              引用 · {job.source.title} · {job.source.version}
            </summary>
            <p>{job.source.excerpt}</p>
          </details>
        )}
        {job.terms.map((term, i) => (
          <p key={i}>{term}</p>
        ))}
        {job.reviews?.map((review, n) => (
          <details key={n}>
            <summary>第 {n + 1} 版约定 · 审阅与批注</summary>
            {review.map((stage) => (
              <section key={stage.label}>
                <strong>
                  {stage.label} · 第 {stage.revision + 1} 稿
                </strong>
                <p className="job-manuscript">{stage.body}</p>
                {stage.notes.map((note, i) => (
                  <p key={i}>{note}</p>
                ))}
              </section>
            ))}
          </details>
        ))}
      </div>
      {output && (
        <section className="job-output">
          <div className="desk-row">
            <h2>检查记录 · {output.version}</h2>
            {job.outputs.length > 1 && (
              <select
                value={output.version}
                aria-label="成果版本"
                onChange={(e) => setRevision(e.target.value)}
              >
                {job.outputs.map((o) => (
                  <option key={o.version}>{o.version}</option>
                ))}
              </select>
            )}
          </div>
          <p>{output.body}</p>
          <button
            className="desk-tool"
            onClick={() =>
              follow({ title: job.title, version: output.version, excerpt: output.body })
            }
          >
            <BookOpen />
            基于这版再交代
          </button>
        </section>
      )}
      {!done && (
        <div className="job-actions">
          {paused ? (
            <Button onClick={() => update("resume")}>恢复检查</Button>
          ) : (
            <Button
              variant="primary"
              onClick={() => {
                setRevision(undefined);
                update(running ? "finish" : "start");
              }}
            >
              {running ? "演示本轮完成" : job.state === "waiting" ? "演示下次检查" : "演示开始执行"}
            </Button>
          )}
          {!running && (
            <>
              {!paused && job.recurring && (
                <Button variant="outline" onClick={() => update("pause")}>
                  暂停
                </Button>
              )}
              <button className="desk-tool" onClick={() => setConfirm(true)}>
                提前结束
              </button>
            </>
          )}
        </div>
      )}
      <section aria-label="委托经过" className="job-trail">
        <h2>委托经过</h2>
        <ol>
          {job.events.map((event, i) => (
            <li key={i}>{event}</li>
          ))}
        </ol>
      </section>
      <p className="desk-label">本地演示 · 无联网检查或真实推送</p>
      {confirm && (
        <ModalShell
          open
          onClose={() => setConfirm(false)}
          title="提前结束这件工作？"
          bodyClassName="desk-panel"
          footer={
            <>
              <Button variant="outline" onClick={() => setConfirm(false)}>
                继续保留
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setConfirm(false);
                  update("end");
                }}
              >
                确认结束
              </Button>
            </>
          }
        >
          <p>停止后续检查，已有的成果和记录会保留。</p>
        </ModalShell>
      )}
    </article>
  );
}
