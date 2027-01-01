import { Planner } from "./planner";
import { ChatDialog } from "./chat";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  ChevronRight,
  Cpu,
  ArrowRight,
  LockKeyhole,
  RefreshCw,
  Settings,
  UserRound,
} from "lucide-react";
import { Alert, Button } from "../../components/mira-design/index.ts";
import { DeskFrame, type Tab } from "../workspace-shell/desk-frame";
import { AccountPanel } from "../account/account";
import { useAccount, type Account, type WorkspaceMode } from "../account/use-account";
import { GeneralSettingsPage } from "../settings/general-settings";
import { Board, Greeting } from "./board";
import { Compose, type Editor } from "./compose";
import { WorkDetail } from "./detail";
import { client, message, nextWake, type Work } from "./client";
import "../work/night/jobs.css";
import "./private.css";

const ModelSettings = lazy(() => import("../settings/models/page"));
const paths = { home: "/", work: "/tasks", library: "/artifacts" };
type Session = ReturnType<typeof useAccount>;
function Workspace({ account, run, tab }: { account: Account; run: Session["run"]; tab: Tab }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [items, setItems] = useState<Work[]>();
  const [failure, setFailure] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [chatting, chat] = useState(false);
  const [loading, setLoading] = useState(false);
  const current = useRef<AbortController | null>(null);
  const revision = account.modelCenter ? account.modelRevision : undefined;
  const api = useMemo(
    () => client(account.epoch, () => void run(), revision),
    [account.epoch, run, revision],
  );
  const refresh = useCallback(() => {
    current.current?.abort();
    const ctl = new AbortController();
    current.current = ctl;
    setLoading(true);
    void api
      .list(AbortSignal.any([ctl.signal, AbortSignal.timeout(15000)]))
      .then((data) => {
        if (ctl.signal.aborted) return;
        setItems(data);
        setFailure("");
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setFailure(message(e));
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
  }, [api]);
  useEffect(() => {
    refresh();
    return () => current.current?.abort();
  }, [refresh]);
  // Read once at a known milestone. The browser never drives a wake or polls an idle space.
  useEffect(() => {
    if (!items || failure) return;
    const next = items.map(nextWake).filter((t): t is number => t !== null);
    if (!next.length) return;
    const wait = Math.min(...next) - Date.now();
    const timer = setTimeout(refresh, Math.min(2147483000, wait < 0 ? 10000 : wait + 1200));
    return () => clearTimeout(timer);
  }, [items, refresh, failure]);
  const id = pathname.split("/")[2];
  const item = items?.find((w) => w.occurrence === id);
  const hosted = account.hosting === "active" || account.hosting === "pending";
  const compose = (e: Editor) => {
    const ref = e.draft?.sourceId;
    const source = ref ? items?.find((w) => w.occurrence === ref) : e.source;
    setEditor(source ? { ...e, source } : e);
  };
  function close(occurrence?: string) {
    setEditor(undefined);
    refresh();
    if (occurrence) void navigate("/tasks/" + occurrence);
  }
  const invalid =
    pathname !== paths[tab] &&
    (!item ||
      pathname !== paths[tab] + "/" + item.occurrence ||
      tab === "home" ||
      (tab === "library" && item.report?.status !== "delivered"));
  return (
    <>
      {failure && (
        <Alert variant="warning">
          {failure} {items ? "上次读取的记录可能已变化。" : ""}
        </Alert>
      )}
      {!hosted && items?.some((w) => w.report && nextWake(w) !== null) && (
        <Alert variant="warning">
          离线托管需要确认，原委托不会自动转给新授权。<Link to="/account">查看账号</Link>
        </Alert>
      )}
      {!items ? (
        loading && <p role="status">正在读取私人空间…</p>
      ) : invalid ? (
        <p className="omm-empty">
          {loading ? "正在核对记录…" : "找不到这条记录，或成果尚未交付。"}{" "}
          <Link to={paths[tab]}>返回列表</Link>
        </p>
      ) : item ? (
        <WorkDetail
          key={pathname}
          item={item}
          library={tab === "library"}
          api={api}
          refresh={refresh}
          compose={compose}
        />
      ) : (
        <Board
          intelligent={Boolean(account.planner)}
          chat={account.modelCenter ? () => chat(true) : undefined}
          tab={tab}
          items={items}
          name={account.displayName ?? "朋友"}
          compose={compose}
        />
      )}
      <div className="desk-label">
        <LockKeyhole size={14} />
        {account.privateHost ? "云端私人空间" : "本机隔离空间"} · 上海时间{" "}
        <button className="desk-tool" onClick={refresh} disabled={loading}>
          <RefreshCw />
          {loading ? "读取中" : "刷新"}
        </button>
      </div>
      {chatting && (
        <ChatDialog
          account={account}
          api={api}
          close={() => chat(false)}
          draft={(initialText) => {
            chat(false);
            compose({ initialText });
          }}
        />
      )}
      {editor &&
        (editor.draft?.outline || (!editor.draft && !editor.manual && account.planner) ? (
          <Planner
            editor={editor}
            model={account.planner}
            planProvider={account.modelCenter ? account.planProvider : undefined}
            writer={
              account.modelCenter
                ? account.briefProvider && account.briefModel
                  ? account.briefProvider + " · " + account.briefModel
                  : "未启用的晨报模型"
                : undefined
            }
            isolated={!!account.isolatedHost}
            collecting={!!account.collecting}
            briefing={account.briefing === true}
            api={api}
            hosted={hosted}
            close={close}
            authorize={() => void run("offline", account.epoch)}
            manual={(initialText) => setEditor({ ...editor, manual: true, initialText })}
          />
        ) : (
          <Compose
            isolated={!!account.isolatedHost}
            editor={editor}
            api={api}
            hosted={hosted}
            close={close}
            authorize={() => void run("offline", account.epoch)}
          />
        ))}
    </>
  );
}
export default function PrivateDesk({ workspace = "private" }: { workspace?: WorkspaceMode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const accountPage = pathname === "/account";
  const modelPage = pathname === "/settings/models";
  const session = useAccount(accountPage, workspace, modelPage);
  const { view, run } = session;
  const tab = pathname.startsWith("/tasks")
    ? "work"
    : pathname.startsWith("/artifacts")
      ? "library"
      : "home";
  const settings = pathname === "/settings/general";
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  const owner = typeof view === "object" ? view.account : null;
  return (
    <DeskFrame
      active={accountPage || settings || modelPage ? null : tab}
      onNavigate={(t) => void navigate(paths[t])}
      tools={
        <div className="desk-tools justify-self-end">
          <Link to="/account" className="desk-tool" aria-label="私人空间">
            <UserRound />
            {owner?.displayName ?? "账号"}
          </Link>
          <Link className="desk-tool min-w-11" to="/settings/general" aria-label="设置">
            <Settings />
          </Link>
        </div>
      }
    >
      <main className="desk-wrap">
        {settings ? (
          <div className="mx-auto mt-7 max-w-3xl">
            {owner?.modelCenter && (
              <Link
                to="/settings/models"
                className="mb-6 flex min-h-14 items-center gap-3 border-b border-border pb-4 text-sm"
              >
                <Cpu className="text-primary" size={20} />
                <span className="grow">
                  <strong className="block font-semibold">模型与推理</strong>
                  <span className="text-xs text-text-secondary">
                    服务商、私人对话、委托起草、晨报撰写与每月预算
                  </span>
                </span>
                <ChevronRight className="text-icon-secondary" size={17} />
              </Link>
            )}
            <GeneralSettingsPage />
          </div>
        ) : modelPage && owner ? (
          owner.modelCenter ? (
            <Suspense fallback={<p role="status">正在打开模型设置…</p>}>
              <ModelSettings key={owner.epoch} epoch={owner.epoch} expired={run} />
            </Suspense>
          ) : (
            <p className="omm-empty">
              此空间尚未开放模型设置。
              <Link to="/settings/general" className="omm-link">
                返回设置
              </Link>
            </p>
          )
        ) : accountPage || view === "unavailable" || view === "disabled" ? (
          <AccountPanel session={session} />
        ) : view === "guest" ? (
          <>
            <Greeting summary="写下要交代的事，关掉页面也能按时收到。" />
            <section className="desk-request">
              <div className="desk-kicker">私人工作台</div>
              <p className="desk-prompt">用 Mira ID 登录，找回你的委托与成果。</p>
              <div className="desk-row">
                <small>
                  {workspace === "cloud" ? "私人空间 · 仅限已开通的 Mira ID" : "仅限本机隔离账号"}
                </small>
                <Button variant="primary" size="lg" onClick={() => void run("login")}>
                  使用 Mira ID 登录
                  <ArrowRight size={16} />
                </Button>
              </div>
            </section>
          </>
        ) : owner ? (
          <Workspace key={owner.epoch} account={owner} run={run} tab={tab} />
        ) : (
          <p role="status">正在打开工作台…</p>
        )}
      </main>
    </DeskFrame>
  );
}
