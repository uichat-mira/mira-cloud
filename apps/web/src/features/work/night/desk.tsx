import "./desk.css";
import "./home.css";
import "./jobs.css";
import { CreateWork } from "./create-work";
import { JobDetail } from "./job-detail";
import { readJobs, updateJob, type Source } from "./jobs";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowLeft, BookOpen, ChevronDown, Clock3, House, Layers } from "lucide-react";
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

type Panel = "create" | "settings" | "demo" | "reset" | "edit" | "about";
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

type Detail = { tab: "work" | "library"; content: React.ReactNode };
export default function NightDesk({ detail }: { detail?: Detail }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [record, setRecord] = useState(restore);
  const [jobs, setJobs] = useState(() => {
    try {
      return readJobs();
    } catch {
      return null;
    }
  });
  const [source, setSource] = useState<Source>();
  const jobId = params.get("job");
  const job = jobs?.find((item) => item.id === jobId);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState("");
  const [intent, setIntent] = useState("");
  const main = useRef<HTMLElement>(null);
  const view = params.get("night");
  const session = record?.session;
  const page =
    detail?.tab ?? (jobId ? (view === "library" ? "library" : "work") : selectView(view, record));
  const active =
    page === "progress" && session?.report === "delivered"
      ? "library"
      : page === "plan" || page === "progress"
        ? "work"
        : page;
  const close = () => setPanel(null);
  function create(ref?: Source) {
    setSource(ref);
    setPanel("create");
  }
  function go(target: View, replace = false) {
    close();
    setError("");
    navigate(target === "home" ? "/" : "/?night=" + target, { replace });
  }
  const now = session?.now ?? START;
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    if (window.scrollY) window.scrollTo(0, 0);
  }, [page, now, jobId, view]);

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
  function commit(at?: number, verified = false) {
    if (!record) return;
    if (session) {
      if (at && persist(record.draft, advance(session, at))) go("progress", true);
      return;
    }
    const draft = acceptTogether(record.draft, verified);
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
        {!jobs && (
          <p role="alert" className="desk-error">
            本标签页的其他委托读取失败，已保留原记录。
          </p>
        )}
        {detail ? (
          <article className="desk-page desk-detail">
            <div className="desk-row desk-sub">
              <button className="desk-tool" onClick={() => go(detail.tab)}>
                <ArrowLeft />
                {detail.tab === "work" ? "我的委托" : "我的成果"}
              </button>
            </div>
            {detail.content}
          </article>
        ) : jobId ? (
          job ? (
            <JobDetail
              key={job.id}
              job={job}
              library={page === "library"}
              back={() => go(page === "library" ? "library" : "work")}
              follow={create}
              update={(action) => {
                try {
                  setJobs(updateJob(job, action));
                  setError("");
                } catch {
                  setError("委托状态未保存。请检查浏览器存储并刷新后重试。");
                }
              }}
            />
          ) : (
            <div className="desk-page">
              <p role="alert">本标签页找不到这件工作。</p>
              <Button onClick={() => go("work")}>返回我的委托</Button>
            </div>
          )
        ) : !record ? (
          <div className="desk-page">
            <p role="alert">本页记录不完整，请重新体验。</p>
            <Button onClick={reset}>重新体验</Button>
          </div>
        ) : page === "progress" && session ? (
          <OvernightWork
            draft={record.draft}
            session={session}
            onContinue={() => {
              const finding = session.checks.find((c) => c.kind === "important");
              const count = session.checks.filter((c) => c.kind !== "skipped").length;
              create({
                title: session.plan.subject,
                version: "v1",
                excerpt:
                  "检查 " +
                  count +
                  " 次。" +
                  (finding
                    ? [finding.title, finding.detail, "来源 · " + finding.source].join(" ")
                    : "没有已核实的重要变化。"),
              });
            }}
            update={(run) => persist(record.draft, run)}
            back={() => go("home")}
            reset={reset}
          />
        ) : page === "plan" ? (
          <Brief
            draft={record.draft}
            adjust={adjust}
            review={review}
            accept={(verified) => commit(undefined, verified)}
            back={() => go("home")}
          />
        ) : (
          <Home
            archive={view === "archive"}
            jobs={jobs ?? []}
            create={() => create()}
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
      {panel === "create" && (
        <CreateWork
          source={source}
          close={close}
          created={(id) => {
            setJobs(readJobs());
            close();
            setParams({ job: id });
            setError("");
          }}
        />
      )}
      {panel === "settings" && record && !session && (
        <PlanSettings draft={record.draft} close={close} save={(next) => persist(next)} />
      )}
      {panel === "demo" && record && (
        <Demo
          update={(next) => {
            if (persist(record.draft, next)) go("progress", true);
          }}
          record={record}
          open={open}
          close={close}
          reset={reset}
          jump={commit}
        />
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
          <p>点击「演示」推进晨报时间。其他工作可在详情页里单独演示。</p>
          <div className="desk-shortcuts">
            <Link to="/notifications">通知记录</Link>
            <Link to="/settings/notifications">提醒偏好</Link>
            <Link to="/settings/general">通用设置</Link>
            <Link to="/diagnostics">诊断</Link>
          </div>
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
