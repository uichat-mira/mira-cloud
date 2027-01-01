import { Link } from "react-router";
import {
  Activity,
  ArrowRight,
  BookOpen,
  ChevronRight,
  Feather,
  MoonStar,
  Plus,
  MessageCircle,
  Sunrise,
} from "lucide-react";
import { Button } from "../../components/mira-design/Button";
import { Coast } from "../workspace-shell/coast";
import type { Tab } from "../workspace-shell/desk-frame";
import { chinaDate, live, stamp, status, title, type Work } from "./client";
import type { Editor } from "./compose";

export function Greeting({ name, summary }: { name?: string | undefined; summary: string }) {
  const now = Date.now();
  const hour = Number(chinaDate(now).slice(11, 13));
  const isDay = hour >= 6 && hour < 18;
  const Icon = isDay ? Sunrise : MoonStar;
  const greeting = hour < 6 ? "夜深了" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";
  return (
    <div className="desk-hero">
      <div>
        <div className="desk-kicker">
          <Icon />
          {new Intl.DateTimeFormat("zh-CN", {
            timeZone: "Asia/Shanghai",
            month: "long",
            day: "numeric",
            weekday: "long",
          }).format(now)}
        </div>
        <h1>
          {name ? (
            <>
              {greeting}，<em>{name}</em>
            </>
          ) : (
            "有事，交给我"
          )}
          <span>。</span>
        </h1>
        <p>{summary}</p>
      </div>
      <Coast morning={isDay} />
    </div>
  );
}
function List({
  items,
  library,
  home,
  create,
}: {
  items: Work[];
  library: boolean;
  home: boolean;
  create: () => void;
}) {
  const path = library ? "/artifacts" : "/tasks";
  return (
    <section className="desk-board">
      <div className="desk-row">
        <h2>
          {library ? (home ? "最近交付" : "全部成果") : home ? "手头的事" : "全部委托"}
          <small>{items.length}</small>
        </h2>
        {!library && (
          <button className="desk-tool desk-new" onClick={create}>
            <Plus />
            交代新工作
          </button>
        )}
        {home && (
          <Link className="desk-tool" to={path}>
            {library ? "全部成果" : "全部委托"}
            <ChevronRight />
          </Link>
        )}
      </div>
      {items.length === 0 ? (
        <p className="omm-empty">{library ? "交付后，正文会保存在这里。" : "还没有要处理的事。"}</p>
      ) : (
        items.slice(0, home ? 3 : undefined).map((w) => (
          <Link className="desk-item" key={w.occurrence} to={path + "/" + w.occurrence}>
            <span
              className={
                !w.report || (library && !w.seen) ? "desk-wait" : live(w) ? "desk-active" : ""
              }
            >
              {library ? <BookOpen /> : w.report ? <Activity /> : <Feather />}
            </span>
            <div>
              <strong>{title(w.outline?.goal || w.intent)}</strong>
              <small>
                {status(w)} · 第 {w.version} 版
              </small>
            </div>
            <ChevronRight />
          </Link>
        ))
      )}
    </section>
  );
}
export function Board({
  chat,
  intelligent,
  tab,
  items,
  name,
  compose,
}: {
  chat?: (() => void) | undefined;
  intelligent: boolean;
  tab: Tab;
  items: Work[];
  name: string;
  compose: (e: Editor) => void;
}) {
  const home = tab === "home";
  const active = items.filter(live);
  const drafts = items.filter((w) => !w.report);
  const delivered = items
    .filter((w) => w.report?.status === "delivered")
    .sort((a, b) => b.report!.deliveredAt! - a.report!.deliveredAt!);
  const unread = delivered.filter((w) => !w.seen);
  const latest = drafts[0] ?? unread[0] ?? active[0];
  const summary = drafts.length
    ? drafts.length + " 份草稿等你确认。"
    : unread.length
      ? unread.length + " 份成果送到了。"
      : active.length
        ? "有 " + active.length + " 件事正在安排。"
        : "今天想交代点什么？";
  const read = latest?.report?.status === "delivered";
  const target = latest ? (read ? "/artifacts/" : "/tasks/") + latest.occurrence : "";
  const create = () => compose({});
  const review = () => compose(latest ? { draft: latest, review: true } : {});
  return (
    <>
      {home ? (
        <>
          <Greeting name={name} summary={summary} />
          <section className="desk-request">
            <div className="desk-row">
              <div className="desk-kicker">
                {read ? <BookOpen /> : <Feather />}
                {latest ? status(latest) : "交代一件事"}
              </div>
              {chat && (
                <button className="desk-tool omm-link min-h-11" onClick={chat}>
                  <MessageCircle />和 Mira 聊聊
                </button>
              )}
            </div>
            {latest ? (
              <Link className="desk-prompt omm-clamp" to={target}>
                {latest.outline?.goal || latest.intent}
              </Link>
            ) : (
              <button className="desk-prompt" onClick={create}>
                {intelligent
                  ? "说说你想做的事，我来起草安排。"
                  : "写下想留给自己的话，选个时间，我来送达。"}
              </button>
            )}
            <div className="desk-row">
              <small>
                {latest?.report
                  ? "约定 " + stamp(latest.report.dueAt)
                  : latest
                    ? "第 " + latest.version + " 版 · 仅自己可见"
                    : intelligent
                      ? "模型整理 · 确认后才执行"
                      : "可试两分钟后送达"}
              </small>
              {latest?.report ? (
                <Link to={target} className="desk-tool omm-link">
                  {read ? "读成果" : "查看进展"}
                  <ArrowRight />
                </Link>
              ) : (
                <Button variant="primary" size="lg" onClick={review}>
                  {latest ? (latest.outline ? "查看草案" : "核对安排") : "交代新工作"}
                  <ArrowRight size={16} />
                </Button>
              )}
            </div>
          </section>
        </>
      ) : (
        <h1 className="desk-archive">{tab === "work" ? "我的委托" : "我的成果"}</h1>
      )}
      {tab !== "library" && (
        <List
          items={home ? [...drafts, ...active] : items}
          library={false}
          home={home}
          create={create}
        />
      )}
      {tab !== "work" && <List items={delivered} library home={home} create={create} />}
    </>
  );
}
