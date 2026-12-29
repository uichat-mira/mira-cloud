import { Link } from "react-router";
import { ArrowRight, MoonStar } from "lucide-react";
import { restore } from "./night/record";
import { nightDraftKey, overnightPath } from "./overnight-plan";
import { timeLabel, type Session } from "./overnight-model";

function status(run: Session) {
  if (run.cancellation === "requested") return "取消待确认";
  if (run.deliveryIssue) return "送达失败 · 查看原稿";
  if (run.deliveredAt) return timeLabel(run.deliveredAt) + " 已补交";
  if (run.status === "ended") return run.summary ? "查看结案摘要" : "已提前结束";
  if (run.status === "completed") return "查看报告";
  if (run.inFlight) return "本期检查中";
  if (run.report === "ready") return "已生成 · 等待送达";
  if (run.status === "paused") return "已暂停";
  return run.checks.length ? "查看进度" : "已接收";
}

// Use the same validated draft/run pair as the main workbench.
export function overnightSummary() {
  const record = restore();
  if (!record) return null;
  const run = record.session;
  if (!run) {
    return {
      work: false,
      pending: false,
      readable: false,
      href: overnightPath,
      title: sessionStorage.getItem(nightDraftKey) ? "晨报 · 继续审阅" : "今晚交代，明早九点收报告",
    };
  }
  const pending =
    run.decision === "pending" && (run.status === "active" || run.status === "paused");
  return {
    work: true,
    pending,
    readable: run.report === "ready" || run.report === "delivered" || !!run.summary,
    href: "/?night=progress",
    title: run.plan.subject + " · " + (pending ? "一份摘要待你决定" : status(run)),
  };
}

export type NightSummary = ReturnType<typeof overnightSummary>;

export function OvernightLink({
  info,
  view,
}: {
  info: NightSummary;
  view?: "attention" | "tasks" | "artifacts";
}) {
  if (!info) return <p role="alert">暂时无法读取晨报委托。</p>;
  if (
    (view === "attention" && !info.pending) ||
    (view === "tasks" && !info.work) ||
    (view === "artifacts" && !info.readable)
  )
    return null;
  return (
    <Link className="workbench-secondary-link" to={info.href}>
      <MoonStar size={15} />
      {info.title} <ArrowRight size={14} />
    </Link>
  );
}
