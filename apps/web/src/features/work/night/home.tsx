import { useState } from "react";
import {
  BookOpen,
  Activity,
  FileText,
  NotebookPen,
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
import { cadence, frequencyOf } from "../overnight-plan";
import type { NightRecord } from "./record";
import { canReviewTogether } from "./record";

const samples = [
  {
    icon: BookOpen,
    tag: "持续关注",
    title: "《见π》选题追踪",
    summary: "两条新线索，已放进本周选题单",
    detail: "这周留意小团队怎么用 AI 做产品。两条线索值得一起看。",
    items: [
      "做小工具的人，为什么又回到本地？看看断网后，录音转写和检索还能不能用。",
      "一个人能维护几款产品？从更新日志里找出他们主动砍掉的功能。",
    ],
  },
  {
    icon: Activity,
    tag: "每周整理",
    title: "Mira 稳定性周报",
    summary: "本周五 18:00 交付",
    detail: "本周会把三个端的变化放在一起看。",
    items: [
      "桌面端和手机端会区分新增问题、反复出现的问题和已有的修复。",
      "使用文档会逐项核对操作步骤和当前界面。",
    ],
  },
  {
    icon: FileText,
    tag: "12 月 28 日",
    title: "独立开发者周选 · 第 12 期",
    summary: "三款值得试用的本地工具",
    detail: "本期先选出三款断网后还可以继续工作的工具。",
    items: [
      "晴窗 · 会议纪要，可标记长录音。",
      "拾页 · 离线阅读，保存正文，稍后同步批注。",
      "木刻 · 原型绘制，支持导出矢量图。",
    ],
  },
  {
    icon: NotebookPen,
    tag: "12 月 26 日",
    title: "《见π》选题备忘",
    summary: "从一颗芯片到一件小作品",
    detail: "把第一次点亮屏幕的过程写给还没接触过硬件的人。",
    items: ["先聊聊没有电脑时，手边的设备能独立做些什么。", "记录一次尝试、一次失败和最后的取舍。"],
  },
];

export type Tab = "home" | "work" | "library";
export type View = Tab | "plan" | "progress";

function statusOf(s: Session) {
  if (s.status === "ended") return "已提前结束";
  if (s.report === "delivered") return "已交付";
  if (s.decision === "pending") return "一份摘要待你决定";
  if (s.report === "ready") return "晨报已写好";
  if (s.status === "paused") return "已暂停";
  return "正在留意";
}

function summary({ session: s, draft }: NightRecord) {
  if (!s) return { message: "两件事进展顺利。", focus: draft.intent };
  const finding = s.checks.find((c) => c.kind === "important");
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
  if (finding) return { message: "有一条新发现。", focus: finding.title };
  return {
    message: "我记下了。",
    focus: s.checks.length ? "暂时没有已核实的新变化。" : "收到。今晚 22:00，我会开始第一次检查。",
  };
}

export function Home({
  tab,
  go,
  record,
  adjust,
  open,
  edit,
}: {
  tab: Tab;
  go: (v: View) => void;
  record: NightRecord;
  adjust: () => void;
  open: () => void;
  edit: () => void;
}) {
  const [sample, setSample] = useState<(typeof samples)[number]>();
  const { draft, session: s } = record;
  const now = s?.now ?? START;
  const morning = now >= 30 * 60;
  const delivered = s?.report === "delivered";
  const live = s && (s.status === "active" || s.status === "paused");
  const reviewed = !canReviewTogether(draft);
  const freq = frequencyOf(draft.stages[1].config["frequency"]);
  const greeting = now < 1440 ? "晚上好" : morning ? "早上好" : "夜深了";
  const Art = morning ? Sunrise : MoonStar;
  const subject = s?.plan.subject;
  const due = s ? timeLabel(deadlineOf(s.plan)) : "";
  const { message, focus } = summary(record);
  function board(kind: "work" | "library") {
    const work = kind === "work";
    const include = work ? live || tab === "work" : delivered;
    return (
      <section className="desk-board">
        <div className="desk-row">
          <h2>
            {work ? "手头的事" : "最近交付"}
            {work && <small>{include ? 3 : 2}</small>}
          </h2>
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
        {samples.slice(work ? 0 : 2, work ? 2 : 4).map((item) => (
          <button className="desk-item" key={item.title} onClick={() => setSample(item)}>
            <span className={work ? "desk-active" : ""}>
              <item.icon />
            </span>
            <div>
              <strong>{item.title}</strong>
              <small>{item.summary}</small>
            </div>
            <small className="max-sm:hidden">{item.tag}</small>
            <ChevronRight />
          </button>
        ))}
      </section>
    );
  }
  return (
    <div className="desk-wrap">
      {tab === "home" ? (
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
              <p>{message}</p>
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
      {tab !== "library" && board("work")}
      {tab !== "work" && board("library")}
      <p className="desk-label">
        <LockKeyhole size={14} />
        交互原型 · 示例数据只保存在当前标签页
      </p>
      {sample && (
        <ModalShell
          open
          width={450}
          bodyClassName="desk-panel"
          title={sample.title}
          onClose={() => setSample(undefined)}
          footer={null}
        >
          <p>{sample.detail}</p>
          {sample.items.map((t) => (
            <p className="desk-example" key={t}>
              {t}
            </p>
          ))}
        </ModalShell>
      )}
    </div>
  );
}
