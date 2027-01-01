import { useEffect, useState, useRef } from "react";
import { BookOpen } from "lucide-react";
import {
  message,
  stamp,
  tomorrow,
  type Candidate,
  type DeskClient,
  type Selection,
  type Service,
  type Work,
  type Finding,
} from "./client";
const names = {
  guanlan_news_recent: "近期新闻",
  whoyou_mail_search: "收件箱主题",
  list_devices: "设备名称和在线状态",
};
export function readScope(
  s: Selection,
  deliverable: Candidate["outline"]["deliverable"],
  writer?: string,
) {
  const range =
    s.tool === "list_devices"
      ? "不执行设备操作"
      : s.query
        ? "筛选词「" + s.query + "」"
        : "不加关键词筛选";
  return [
    s.appId + " / " + s.serviceId,
    names[s.tool],
    range,
    "每次只读最多 40 条，累计保留前 48 条新增或变更记录。",
    deliverable === "brief"
      ? writer
        ? "最多调用一次 " +
          writer +
          "，提供关注重点、来源标题与必要摘要。目标变化或无法成稿时交付资料清单。"
        : "资料、时间和本月额度充足时，最多调用一次自托管模型，生成带来源编号的晨报。无法成稿时交付资料清单，不外发。"
      : "只交付资料清单，不生成分析报告，不外发。",
  ].join(" · ");
}

export function SourcePicker({
  writer,
  briefing,
  api,
  plan,
  change,
}: {
  api: DeskClient;
  writer?: string | undefined;
  briefing: boolean;
  plan: Candidate;
  change: (p: Candidate) => void;
}) {
  const [list, setList] = useState<Service[]>();
  const [loading, setLoading] = useState(false);
  const [error, fail] = useState("");
  const [choice, choose] = useState<Selection[]>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const current = plan.outline.selection;
  const brief = plan.outline.deliverable === "brief";
  function setBrief(enabled: boolean) {
    const outline = { ...plan.outline };
    if (enabled) outline.deliverable = "brief";
    else delete outline.deliverable;
    change({ ...plan, outline });
  }
  async function load(s?: Service) {
    if (loading) return;
    const stop = new AbortController();
    pending.current = stop;
    fail("");
    setLoading(true);
    try {
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(16000)]);
      if (!s) setList(await api.services(signal));
      else {
        const { stamp, tools } = await api.readers(s, signal);
        if (!tools.length) fail("这个实例没有可用于采集的只读工具。");
        choose(
          tools.map((tool) => ({ appId: s.appId, serviceId: s.serviceId, stamp, tool, query: "" })),
        );
      }
    } catch (e) {
      if (!stop.signal.aborted) fail(message(e));
    } finally {
      if (!stop.signal.aborted) setLoading(false);
    }
  }
  function bind(selection: Selection) {
    const date = Date.parse(tomorrow() + "T09:00:00+08:00");
    const timing = plan.timing === "once" && plan.deadline === date ? "overnight" : plan.timing;
    change({ ...plan, timing, outline: { ...plan.outline, selection } });
    setList(undefined);
    choose(undefined);
  }
  return (
    <section className="omm-sources">
      <h3>
        <BookOpen size={16} />
        只读来源
      </h3>
      {current && (
        <>
          <p>
            {names[current.tool]} · {current.appId}
          </p>
          {current.tool !== "list_devices" && (
            <label>
              筛选词（可选）
              <input
                className="desk-input"
                maxLength={100}
                placeholder="留空读取近期可见内容"
                value={current.query}
                onChange={(e) => bind({ ...current, query: e.target.value })}
              />
            </label>
          )}
          <small>
            {current.tool === "list_devices"
              ? "只读取设备名称、标识和在线状态。"
              : "只向来源提交筛选词，关注重点不会自动用作筛选条件。"}
          </small>
          {plan.outline.question && (
            <button
              className="desk-tool"
              onClick={() => change({ ...plan, outline: { ...plan.outline, question: "" } })}
            >
              按当前来源和筛选范围采集
            </button>
          )}
        </>
      )}
      {!list && (
        <button disabled={loading} className="desk-tool" onClick={() => void load()}>
          {current ? "更换来源" : "选择已授权的服务"}
        </button>
      )}
      {list && (
        <>
          <p>选中服务后才会检查可读工具。确认委托后才读取资料。</p>
          {!list.length && <p>这个账号还没有已授权服务。</p>}
          {list.map((s) => (
            <button
              type="button"
              className="desk-tool"
              disabled={loading || s.status !== "available"}
              key={s.appId + "/" + s.serviceId}
              onClick={() => {
                choose(undefined);
                void load(s);
              }}
            >
              {s.name} · {s.appId}
              {s.status !== "available" ? " · 暂不兼容" : ""}
            </button>
          ))}
          {choice?.map((s) => (
            <button key={s.tool} className="desk-tool" disabled={loading} onClick={() => bind(s)}>
              采用 · {names[s.tool]} · {s.appId}
            </button>
          ))}
        </>
      )}
      {current && briefing && (
        <div>
          <h3>交付形式</h3>
          <div className="job-period omm-hours" role="group" aria-label="交付形式">
            <button aria-pressed={!brief} onClick={() => setBrief(false)}>
              资料清单
            </button>
            <button aria-pressed={brief} onClick={() => setBrief(true)}>
              生成晨报
            </button>
          </div>
          <small>
            {brief
              ? "由" + (writer ?? "自托管模型") + "撰写，附来源编号。未能成稿时仍会整理资料清单。"
              : "仅整理新资料和变更，交付时不调用模型。"}
          </small>
        </div>
      )}
      {current && !briefing && brief && (
        <p role="alert">
          当前环境暂未开放晨报。
          <button className="desk-tool" onClick={() => setBrief(false)}>
            改为资料清单
          </button>
        </p>
      )}
      {loading && <p role="status">正在核对来源…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function EvidenceList({
  item,
  api,
  delivered,
}: {
  item: Work;
  api: DeskClient;
  delivered?: Finding[];
}) {
  const [live, setItems] = useState<Finding[]>();
  const items = delivered ?? live;
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  const { occurrence, version } = item;
  const count = item.report?.checks.length;
  useEffect(() => {
    if (delivered) return;
    const ctl = new AbortController();
    void api
      .evidence(item, ctl.signal)
      .then((rows) => {
        if (!ctl.signal.aborted) {
          fail("");
          setItems(rows);
        }
      })
      .catch((e) => {
        if (!ctl.signal.aborted) fail(message(e));
      });
    return () => ctl.abort();
  }, [api, occurrence, version, attempt, count, delivered]);
  return (
    <section className="omm-evidence">
      <h2>采集到的资料{items && " · " + items.length}</h2>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            className="desk-tool"
            onClick={() => {
              fail("");
              retry(attempt + 1);
            }}
          >
            重试
          </button>
        </p>
      )}
      {!items && !error && <p role="status">正在读取…</p>}
      {items?.length === 0 && <p>{count ? "暂无资料，请查看执行记录。" : "等待第一次读取。"}</p>}
      {items?.map((x, i) => (
        <article key={i}>
          <small>
            {x.change === "added" ? "新增" : "变更"} · {x.source} · {stamp(x.observedAt)} 采集
          </small>
          <h3>
            {item.outline?.deliverable === "brief" && `[${i + 1}] `}
            {x.title || x.source}
          </h3>
          {x.detail && <p>{x.detail}</p>}
          {x.publishedAt !== null && <small>来源时间 · {stamp(x.publishedAt)}</small>}
          <details>
            <summary>{x.url ? "原文地址和来源标识" : "来源标识"}</summary>
            {x.url && <p>{x.url}</p>}
            {x.id}
          </details>
        </article>
      ))}
    </section>
  );
}
