import { useState } from "react";
import { Link } from "react-router";
import {
  BookOpen,
  Activity,
  FileText,
  Plus,
  MoonStar,
  Sunrise,
  Feather,
  SlidersHorizontal,
  ArrowRight,
  ChevronRight,
  LockKeyhole,
} from "lucide-react";
import { Button } from "../../../components/mira-design/Button";
import { ModalShell } from "../../../components/mira-design/Modal";
import { Coast } from "./coast";
import { START, deadlineOf, timeLabel, type Session } from "../overnight-model";
import { cadence, frequencyOf, nightPlan } from "../overnight-plan";
import type { NightRecord } from "./record";
import { canReviewTogether } from "./record";
import { previewTasks, previewArtifacts } from "../fixture-data";
import { pendingDecisions, taskWithDecision } from "../decision-state";
import { deskDetailPath } from "./links";
import { jobStatus, type Job } from "./jobs";

export type Tab = "home" | "work" | "library";
export type View = Tab | "plan" | "progress";

function statusOf(s: Session) {
  if (s.deliveryIssue) return "送达失败";
  if (s.cancellation === "requested") return "取消待确认";
  if (s.summary) return "查看结案摘要";
  if (s.status === "ended") return "已提前结束";
  if (s.inFlight) return "本期检查中";
  if (s.report === "delivered") return "已交付";
  if (s.decision === "pending") return "一份摘要待你决定";
  if (s.report === "ready") return "晨报已写好";
  if (s.status === "paused") return "已暂停";
  return "正在留意";
}

function summary({ session: s, draft }: NightRecord) {
  if (!s) return { message: "今晚想交代点什么？", focus: draft.intent };
  if (s.deliveryIssue)
    return { message: "晨报还没送到。", focus: "报告已写好。可以先读报告，再试一次送达。" };
  if (s.cancellation === "requested")
    return { message: "正在等取消回执。", focus: "已停后续安排。这一次检查还在等确认。" };
  if (s.inFlight)
    return { message: "本期检查中。", focus: timeLabel(s.inFlight.at) + " 的检查还没有结果。" };
  const finding = s.checks.find((c) => c.kind === "important");
  if (s.summary)
    return {
      message: "已生成结案摘要。",
      focus: "本次委托已提前结束，结案摘要和检查记录都保留了。",
    };
  if (s.status === "ended") return { message: "已保留检查记录。", focus: "本次委托已提前结束。" };
  if (s.report === "delivered")
    return {
      message: "昨晚的晨报到了。",
      focus: finding?.title ?? "晨报已送达，来看看昨晚的记录。",
    };
  if (s.report === "ready")
    return {
      message: "晨报已写好。",
      focus: "等到 " + timeLabel(deadlineOf(s.plan)) + " 我再交给你。",
    };
  if (s.status === "paused")
    return { message: "已暂停检查。", focus: "检查已暂停，晨报仍会按时交付。" };
  if (s.checks.at(-1)?.kind === "failed")
    return {
      message: "最近一次检查失败。",
      focus: "这次没能核实资料。已保留其他检查结果，后续安排继续。",
    };
  if (finding) return { message: "有一条新发现。", focus: finding.title };
  return {
    message: "我记下了。",
    focus: s.checks.length ? "暂时没有已核实的新变化。" : "收到。今晚 22:00，我会开始第一次检查。",
  };
}

export function Home({
  tab,
  archive,
  go,
  record,
  adjust,
  open,
  edit,
  jobs,
  create,
}: {
  tab: Tab;
  archive: boolean;
  go: (v: View) => void;
  record: NightRecord;
  adjust: () => void;
  open: () => void;
  edit: () => void;
  jobs: Job[];
  create: () => void;
}) {
  const [attention, setAttention] = useState(false);
  const pending = pendingDecisions();
  const { draft, session: s } = record;
  const now = s?.now ?? START;
  const morning = now >= 30 * 60;
  const delivered = s?.report === "delivered";
  const needsAction =
    s && s.decision === "pending" && (s.status === "active" || s.status === "paused");
  const count = pending.length + Number(Boolean(needsAction));
  const reviewed = !canReviewTogether(draft);
  const freq = frequencyOf(draft.stages[1].config["frequency"]);
  const greeting = now < 1440 ? "晚上好" : morning ? "早上好" : "夜深了";
  const Art = morning ? Sunrise : MoonStar;
  const subject = s?.plan.subject ?? nightPlan(draft)?.subject;
  const due = s ? timeLabel(s.deliveredAt ?? deadlineOf(s.plan)) : "";
  const { message, focus } = summary(record);
  function board(kind: "work" | "library") {
    const work = kind === "work";
    const include = work
      ? tab === "work" ||
        (s
          ? s.status === "active" || s.status === "paused" || s.cancellation === "requested"
          : reviewed)
      : delivered || s?.report === "ready" || s?.summary;
    const visibleJobs = jobs.filter((job) =>
      work ? tab === "work" || (job.state !== "done" && job.state !== "ended") : job.outputs.length,
    );
    const total =
      visibleJobs.length +
      Number(Boolean(include)) +
      (work ? previewTasks.length : previewArtifacts.length);
    return (
      <section className="desk-board">
        <div className="desk-row">
          <h2>
            {work ? "手头的事" : "最近交付"}
            <small>{total}</small>
          </h2>
          {work && (
            <button className="desk-tool desk-new" onClick={create}>
              <Plus />
              交代新工作
            </button>
          )}
          {tab === "home" && (
            <button className="desk-tool" onClick={() => go(kind)}>
              {work ? "全部委托" : "全部成果"}
              <ChevronRight />
            </button>
          )}
        </div>
        {include && (
          <button className="desk-item" onClick={open}>
            <span>
              <Art />
            </span>
            <div>
              <strong>{subject ?? "AI 行业晨报"}</strong>
              <small>
                {s
                  ? statusOf(s) + (s.bookmarked ? " · 已收藏" : "")
                  : reviewed
                    ? "继续审阅"
                    : "待交代"}
              </small>
            </div>
            <ChevronRight />
          </button>
        )}
        {visibleJobs.map((job) => (
          <Link
            key={job.id}
            className="desk-item"
            to={"/?job=" + job.id + (work ? "" : "&night=library")}
          >
            <span className={work ? "desk-active" : ""}>{work ? <Activity /> : <BookOpen />}</span>
            <div>
              <strong>{job.title}</strong>
              <small>
                {work ? jobStatus[job.state] : "检查记录 · " + job.outputs.at(-1)?.version}
                {job.bookmarked ? " · 已收藏" : ""}
              </small>
            </div>
            <ChevronRight />
          </Link>
        ))}
        {work
          ? previewTasks.map(taskWithDecision).map((task) => {
              const action = pending.find((p) => p.taskId === task.id);
              return (
                <Link className="desk-item" key={task.id} to={deskDetailPath("/tasks/" + task.id)}>
                  <span className={action ? "desk-wait" : "desk-active"}>
                    {action ? <Feather /> : <Activity />}
                  </span>
                  <div>
                    <strong>{task.title}</strong>
                    <small>{action?.hint ?? task.next}</small>
                  </div>
                  <ChevronRight />
                </Link>
              );
            })
          : previewArtifacts.map((item) => (
              <Link
                className="desk-item"
                key={item.id}
                to={deskDetailPath("/artifacts/" + item.id)}
              >
                <span>
                  <FileText />
                </span>
                <div>
                  <strong>{item.title}</strong>
                  <small>
                    {item.type} · {item.version}
                  </small>
                </div>
                <ChevronRight />
              </Link>
            ))}
      </section>
    );
  }
  return (
    <div className="desk-wrap">
      {archive ? (
        <section className="desk-archive-only">
          <div className="desk-row">
            <h1 className="desk-archive">没有进行中的委托</h1>
            <Button variant="primary" onClick={create}>
              交代新工作
            </Button>
          </div>
          <p>
            独立演示 · 可从已有成果继续，其他工作仍保留。
            <button className="desk-tool" onClick={() => go("home")}>
              回到工作台 <ArrowRight />
            </button>
          </p>
        </section>
      ) : tab === "home" ? (
        <>
          <div className="desk-hero">
            <div>
              <div className="desk-kicker">
                <Art />
                {now < 1440 ? "12 月 29 日 · 星期二" : "12 月 30 日 · 星期三"}
              </div>
              <h1>
                {greeting}，<em>Tomz</em>
                <span>。</span>
              </h1>
              {count ? (
                <button className="desk-tool desk-attention" onClick={() => setAttention(true)}>
                  {count} 件事等你处理
                  <ChevronRight />
                </button>
              ) : (
                <p>{message}</p>
              )}
            </div>
            <Coast morning={morning} />
          </div>
          <section className="desk-request">
            <div className="desk-kicker">
              {s ? <Art /> : <Feather />}
              {s ? subject + " · " + statusOf(s) : "交代一件事"}
            </div>
            <button
              className="desk-prompt"
              onClick={s || reviewed ? open : edit}
              aria-label={!s && !reviewed ? "修改交代原话" : undefined}
            >
              {focus}
            </button>
            <div className="desk-row">
              {!s && !reviewed ? (
                <button className="desk-tool" onClick={adjust}>
                  <SlidersHorizontal />
                  {freq ? cadence(freq) + "检查" : "节奏待确认"}
                  <span> · 仅自己可见</span>
                </button>
              ) : (
                <small>
                  {!s
                    ? "草稿已保存"
                    : delivered
                      ? due + " 送达"
                      : s.deliveryIssue
                        ? "尚未送达"
                        : s.status === "ended"
                          ? "记录已保留"
                          : "已检查 " +
                            s.checks.filter((c) => c.kind !== "skipped").length +
                            " 次 · " +
                            due +
                            " 交付"}
                </small>
              )}
              <Button variant="primary" size="lg" onClick={open}>
                {s ? (delivered ? "读晨报" : "查看详情") : reviewed ? "继续审阅" : "看看安排"}{" "}
                <ArrowRight size={16} />
              </Button>
            </div>
          </section>
        </>
      ) : (
        <h1 className="desk-archive">{tab === "work" ? "我的委托" : "我的成果"}</h1>
      )}
      {!archive && tab !== "library" && board("work")}
      {tab !== "work" && board("library")}
      <p className="desk-label">
        <LockKeyhole size={14} />
        交互原型 · 示例数据只保存在当前标签页
      </p>
      {attention && (
        <ModalShell
          open
          title="等你处理"
          width={460}
          bodyClassName="desk-panel"
          onClose={() => setAttention(false)}
          footer={null}
        >
          {needsAction && s && (
            <button
              className="desk-item"
              onClick={() => {
                setAttention(false);
                open();
              }}
            >
              <div>
                <strong>{subject}</strong>
                <small>{statusOf(s)}</small>
              </div>
              <ChevronRight />
            </button>
          )}
          {pending.map((p) => (
            <Link className="desk-item" key={p.id} to={deskDetailPath("/tasks/" + p.taskId)}>
              <div>
                <strong>{p.title}</strong>
                <small>{p.context}</small>
              </div>
              <ChevronRight />
            </Link>
          ))}
        </ModalShell>
      )}
    </div>
  );
}
