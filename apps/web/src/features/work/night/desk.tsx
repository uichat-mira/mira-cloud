import "./desk.css";
import "./home.css";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { BookOpen, ChevronDown, Clock3, House, Layers } from "lucide-react";
import { MiraBrandLogo } from "../../workspace-shell/mira-brand";
import { Button } from "../../../components/mira-design/Button";
import { ModalShell } from "../../../components/mira-design/Modal";
import ConfirmDialog from "../../../components/mira-design/ConfirmDialog";
import { nightDraftKey, overnightPath } from "../overnight-plan";
import { advance, START, start, timeLabel, type Session } from "../overnight-model";
import type { DelegationDraft } from "../delegation-document";
import OvernightWork from "../overnight-work";
import {
  acceptTogether,
  acceptedPlan,
  canReviewTogether,
  clearNight,
  quickDraft,
  restore,
  saveNight,
  type NightRecord,
} from "./record";
import { Brief, PlanSettings } from "./brief";
import { Home, type View } from "./home";
import { Demo } from "./demo";

type Panel = "settings" | "demo" | "reset" | "edit" | "about";
const tabs = [
  ["home", "工作台", House],
  ["work", "委托", Layers],
  ["library", "成果", BookOpen],
] as const;

function selectView(view: string | null, record: NightRecord | null): View {
  if (view === "work" || view === "library") return view;
  if (!record || (view !== "progress" && view !== "plan")) return "home";
  if (record.session) return "progress";
  return canReviewTogether(record.draft) ? "plan" : "home";
}

export default function NightDesk() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [record, setRecord] = useState(restore);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState("");
  const [intent, setIntent] = useState("");
  const main = useRef<HTMLElement>(null);
  const view = params.get("night");
  const session = record?.session;
  const page = selectView(view, record);
  const active =
    page === "progress" && session?.report === "delivered"
      ? "library"
      : page === "plan" || page === "progress"
        ? "work"
        : page;
  const close = () => setPanel(null);
  function go(target: View, replace = false) {
    close();
    setParams(target === "home" ? {} : { night: target }, { replace });
  }
  const now = session?.now ?? START;
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    if (window.scrollY) window.scrollTo(0, 0);
  }, [page, now]);

  function persist(next: DelegationDraft, run: Session | null = null) {
    try {
      saveNight(record, next, run);
      setRecord({ draft: next, session: run });
      setError("");
      close();
      return true;
    } catch {
      setError("未能保存这次改动，请检查浏览器的存储权限后重试。");
      close();
      return false;
    }
  }
  function review(comment: boolean) {
    if (!record || session) return;
    try {
      sessionStorage.setItem(nightDraftKey, JSON.stringify(record.draft));
    } catch {
      setError("无法保存草稿，请检查浏览器的存储权限。");
      return;
    }
    navigate(overnightPath + (comment ? "?comment=1" : ""));
  }
  function open() {
    if (!record) return;
    if (session) go("progress");
    else if (!canReviewTogether(record.draft)) review(false);
    else go("plan");
  }
  function commit(at?: number) {
    if (!record) return;
    if (session) {
      if (at && persist(record.draft, advance(session, at))) go("progress", true);
      return;
    }
    const draft = acceptTogether(record.draft);
    const plan = draft && acceptedPlan(draft);
    if (!draft || !plan) {
      close();
      setError("请在逐阶段审阅中核对尚未确认的内容。");
      return;
    }
    const run = start(plan);
    if (persist(draft, at ? advance(run, at) : run)) go("progress", true);
  }
  function restart() {
    try {
      clearNight();
      setRecord(restore());
      setError("");
      go("home", true);
    } catch {
      setError("无法清除本次演示，请检查浏览器的存储权限。");
      close();
    }
  }
  const reset = () => setPanel("reset");
  const adjust = () => setPanel("settings");
  const nav = tabs.map(([id, label, Icon]) => (
    <button key={id} aria-current={id === active ? "page" : undefined} onClick={() => go(id)}>
      <Icon />
      {label}
    </button>
  ));
  return (
    <div className="desk">
      <header className="desk-bar">
        <div>
          <button className="desk-brand" onClick={() => go("home")}>
            <MiraBrandLogo local />
            <span>
              Oh My{" "}
              <em>
                Mira<i>!</i>
              </em>
            </span>
          </button>
          <nav aria-label="主导航">{nav}</nav>
          <div className="desk-tools">
            <button className="desk-tool" onClick={() => setPanel("demo")} aria-haspopup="dialog">
              <Clock3 />
              演示 · {timeLabel(now)}
              <ChevronDown />
            </button>
            <button aria-label="Tomz 的演示资料" onClick={() => setPanel("about")}>
              T
            </button>
          </div>
        </div>
      </header>
      <main ref={main} tabIndex={-1}>
        {error && (
          <p role="alert" className="desk-error">
            {error}
          </p>
        )}
        {!record ? (
          <div className="desk-page">
            <p role="alert">本页记录不完整，请重新体验。</p>
            <Button onClick={reset}>重新体验</Button>
          </div>
        ) : page === "progress" && session ? (
          <OvernightWork
            draft={record.draft}
            session={session}
            update={(run) => persist(record.draft, run)}
            back={() => go("home")}
            reset={reset}
          />
        ) : page === "plan" ? (
          <Brief
            draft={record.draft}
            adjust={adjust}
            review={review}
            accept={() => commit()}
            back={() => go("home")}
          />
        ) : (
          <Home
            tab={page === "progress" ? "home" : page}
            record={record}
            go={go}
            open={open}
            adjust={adjust}
            edit={() => {
              setIntent(record.draft.intent);
              setPanel("edit");
            }}
          />
        )}
      </main>
      {page !== "progress" && page !== "plan" && (
        <nav className="desk-bottom" aria-label="底部导航">
          {nav}
        </nav>
      )}
      {panel === "settings" && record && !session && (
        <PlanSettings draft={record.draft} close={close} save={(next) => persist(next)} />
      )}
      {panel === "demo" && record && (
        <Demo record={record} open={open} close={close} reset={reset} jump={commit} />
      )}
      {panel === "edit" && (
        <ModalShell
          open
          title="交代一件事"
          width={470}
          bodyClassName="desk-panel"
          onClose={close}
          footer={
            <>
              <Button variant="outline" onClick={close}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={intent.trim().length < 2}
                onClick={() => {
                  if (record && intent.trim() === record.draft.intent) open();
                  else if (persist(quickDraft(intent))) go("plan");
                }}
              >
                看看安排
              </Button>
            </>
          }
        >
          <textarea
            aria-label="交代原话"
            className="desk-input"
            rows={5}
            maxLength={500}
            value={intent}
            onChange={(e) => setIntent(e.currentTarget.value)}
          />
          <p>修改原话后将重新整理安排。仅演示晨报，时间与关注范围可在下一步核对。</p>
        </ModalShell>
      )}
      {panel === "about" && (
        <ModalShell
          open
          title="Oh My Mira!"
          width={420}
          bodyClassName="desk-panel"
          onClose={close}
          footer={null}
        >
          <p>Tomz，今晚交代一件事，明早在这里收结果。点击「演示」即可推进时间。</p>
          <p className="desk-example">
            这是本地交互原型，使用虚构资料，不会访问真实账号、调用模型或推送消息。进度只保存在当前标签页。
          </p>
        </ModalShell>
      )}
      {panel === "reset" && (
        <ModalShell
          open
          title="重新体验"
          width={406}
          bodyClassName="desk-panel"
          onClose={close}
          footer={null}
        >
          <ConfirmDialog
            title="清除本次演示记录？"
            description="本标签页的晨报、检查和批注会一起清除，其他工作不受影响。"
            confirmText="重新开始"
            onCancel={close}
            onConfirm={restart}
          />
        </ModalShell>
      )}
    </div>
  );
}
