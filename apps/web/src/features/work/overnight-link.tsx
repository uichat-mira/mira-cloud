import { Link } from "react-router";
import { ArrowRight, MoonStar } from "lucide-react";
import { isSession } from "./overnight-model";
import { nightDraftKey, nightRunKey, overnightPath } from "./overnight-plan";

export function OvernightLink({ view }: { view?: "attention" | "tasks" | "artifacts" }) {
  let text = "今晚交代，明早九点收报告";
  try {
    const run: unknown = JSON.parse(sessionStorage.getItem(nightRunKey) ?? "null");
    if (isSession(run)) {
      const pending =
        run.decision === "pending" && (run.status === "active" || run.status === "paused");
      if (
        (view === "attention" && !pending) ||
        (view === "artifacts" && run.report !== "delivered")
      )
        return null;
      text =
        "AI 行业晨报 · " +
        (pending
          ? "一份摘要待你决定"
          : { completed: "查看报告", paused: "已暂停", ended: "已提前结束", active: "查看进度" }[
              run.status
            ]);
    } else if (view) return null;
    else if (sessionStorage.getItem(nightDraftKey)) text = "AI 行业晨报 · 继续审阅";
  } catch {
    return null;
  }
  return (
    <Link className="workbench-secondary-link" to={overnightPath}>
      <MoonStar size={15} />
      {text} <ArrowRight size={14} />
    </Link>
  );
}
