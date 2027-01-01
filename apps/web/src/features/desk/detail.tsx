import { EvidenceList } from "./sources";
import { limits } from "./terms";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, BookOpen } from "lucide-react";
import { Button, Alert } from "../../components/mira-design/index.ts";
import { ModalShell } from "../../components/mira-design/Modal";
import ConfirmDialog from "../../components/mira-design/ConfirmDialog";
import {
  live,
  message,
  nextWake,
  preparationLead,
  rhythm,
  stamp,
  status,
  timing,
  title,
  type Control,
  type DeskClient,
  type Work,
} from "./client";
import type { Editor } from "./compose";

type Props = {
  item: Work;
  library: boolean;
  api: DeskClient;
  refresh: () => void;
  compose: (editor: Editor) => void;
};
const synthesisLabels = {
  written: "已生成晨报，可按正文编号核对下方资料。",
  empty: "没有可用于撰写的资料，已整理清单。",
  unavailable: "模型未能按时完成，已整理清单。",
  limit: "本月可用模型额度不足，已整理清单。",
  uncertain: "上次写稿结果无法确认，未重复调用，已整理清单。",
  invalid: "晨报内容或引用未通过核对，已整理清单。",
  paused: "备稿时委托已暂停，已整理清单。",
};
function Artifact({ item, api, refresh, compose }: Props) {
  const [result, setResult] = useState<Awaited<ReturnType<DeskClient["read"]>>>();
  const body = result?.body;
  const synthesis = result?.synthesis ?? item.report?.synthesis;
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const { occurrence, version, seen } = item;
  const deliveredAt = item.report?.deliveredAt;
  useEffect(() => {
    const abort = new AbortController();
    async function open() {
      try {
        const value = await api.read(item, abort.signal);
        if (abort.signal.aborted) return;
        setResult(value);
        if (!seen) {
          await api.markRead(occurrence);
          if (!abort.signal.aborted) refresh();
        }
      } catch (e) {
        if (!abort.signal.aborted) setError(message(e));
      }
    }
    void open();
    return () => abort.abort();
  }, [occurrence, deliveredAt, version, attempt, api, refresh]);
  return (
    <>
      <h1>
        {item.outline?.selection
          ? synthesis?.status === "written"
            ? "私人晨报"
            : "资料清单"
          : item.timing === "overnight"
            ? "晨间检查摘要"
            : "给自己的信"}
      </h1>
      {item.outline?.selection && (
        <p className="mb-2 text-base font-medium wrap-anywhere">{item.outline.goal}</p>
      )}
      <p>
        实际交付于 {stamp(deliveredAt!)} · 第 {version} 版
      </p>
      {error && (
        <Alert variant="warning">
          {error}
          <button
            onClick={() => {
              setError("");
              retry((x) => x + 1);
            }}
          >
            重新读取
          </button>
        </Alert>
      )}
      {synthesis && (
        <div className="mb-4 space-y-1 text-text-secondary wrap-anywhere">
          <p>{synthesisLabels[synthesis.status]}</p>
          {synthesis.input !== undefined && synthesis.output !== undefined && (
            <small className="plan-usage">
              模型 · {synthesis.model} · 输入 {synthesis.input} / 输出 {synthesis.output} tokens
            </small>
          )}
        </div>
      )}
      {body ? (
        <div className="job-output">
          <p className="job-manuscript">{body}</p>
        </div>
      ) : (
        !error && <p role="status">正在读取正文…</p>
      )}
      {result?.findings && <EvidenceList item={item} api={api} delivered={result.findings} />}
      <div className="job-actions">
        <Link className="desk-tool" to={"/tasks/" + occurrence}>
          回看原委托
        </Link>
        {body && (
          <Button variant="primary" onClick={() => compose({ source: item })}>
            用这份成果继续
          </Button>
        )}
      </div>
    </>
  );
}
function Trail({ item }: { item: Work }) {
  const r = item.report;
  if (!r) return null;
  const events = [
    { at: r.accepted.at, text: "已确认第 " + r.accepted.version + " 版" },
    ...r.actions.map((a) => ({
      at: a.at,
      text: { pause: "暂停后续检查", resume: "继续检查", end: "提前结束" }[a.action],
    })),
    ...r.checks.map((c) => ({
      at: c.observedAt ?? c.at,
      text:
        c.added !== undefined
          ? "读取成功 · 新增 " +
            c.added +
            " 条，更新 " +
            c.updated +
            " 条" +
            (c.partial ? " · 仅部分覆盖" : "")
          : {
              checked: "已按时检查",
              missed: "错过检查",
              paused: "暂停期间跳过",
              failed: "来源读取失败，本次存在缺口",
            }[c.result],
    })),
  ];
  if (r.preparedAt && (item.timing === "overnight" || item.outline?.selection))
    events.push({
      at: r.preparedAt,
      text: r.synthesis
        ? synthesisLabels[r.synthesis.status]
        : item.outline?.selection
          ? "已整理资料清单"
          : "已备稿，等待交付",
    });
  if (r.deliveredAt) events.push({ at: r.deliveredAt, text: "已送至成果" });
  return (
    <section className="job-trail">
      <h2>执行记录</h2>
      <ol>
        {events
          .sort((a, b) => a.at - b.at)
          .map((e, i) => (
            <li key={i}>
              {stamp(e.at)} · {e.text}
            </li>
          ))}
      </ol>
    </section>
  );
}
export function WorkDetail(props: Props) {
  const { item, api, library, refresh, compose } = props;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const r = item.report;
  async function change(action: Control) {
    setBusy(true);
    setError("");
    try {
      await api.control(action, item.occurrence);
      setConfirm(false);
      refresh();
    } catch (e) {
      setError(message(e));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }
  const night = item.timing === "overnight" || !!item.outline?.selection;
  const wake = nextWake(item);
  return (
    <article className="job-detail omm-detail">
      <Link to={library ? "/artifacts" : "/tasks"} className="desk-tool">
        <ArrowLeft />
        {library ? "我的成果" : "我的委托"}
      </Link>
      {library ? (
        <Artifact {...props} />
      ) : (
        <>
          <h1>{title(item.outline?.goal || item.intent)}</h1>
          <p role="status">{status(item)}</p>
          <section className="job-terms">
            <h2>{r ? "确认的安排" : "待确认的安排"}</h2>
            <p className="job-manuscript">{item.intent}</p>
            {item.outline && (
              <>
                {item.outline.replies.map((reply, i) => (
                  <p key={i}>补充 · {reply}</p>
                ))}
                <h2>{item.outline.kind === "note" ? "留言正文" : "目标与范围"}</h2>
                <p>{item.outline.goal}</p>
                {item.outline.focus && <p>重点 · {item.outline.focus}</p>}
                {item.outline.question && <p>待补充 · {item.outline.question}</p>}
              </>
            )}
            <p>
              {r ? stamp(r.dueAt) + " 交付" : timing(item)} · 第 {item.version} 版 · 仅自己可见
            </p>
            <p>
              {item.outline
                ? limits({ ...item, outline: item.outline }, "确认时的晨报模型")
                : night
                  ? "前一晚 22:00 至 08:00，" +
                    rhythm(item.intervalHours) +
                    "，08:55 备稿。仅检查运行时间，不采集外部资料。"
                  : "一次性送达原文，不执行文字中提到的其他操作。"}
            </p>
            {wake !== null && wake > Date.now() && night && (
              <p>
                {r?.paused
                  ? "暂停期间不补查，交付时间不变。"
                  : "下一步 · " +
                    stamp(wake) +
                    " " +
                    (wake === r?.dueAt
                      ? "交付"
                      : wake === (r?.dueAt ?? 0) - preparationLead(item)
                        ? item.outline?.selection && !item.outline.deliverable
                          ? "整理清单"
                          : "备稿"
                        : "检查")}
              </p>
            )}
            {item.sourceId && (
              <Link className="desk-tool" to={"/artifacts/" + item.sourceId}>
                <BookOpen />
                查看引用的成果
              </Link>
            )}
            {item.history.length > 0 && (
              <details>
                <summary>查看历史版本</summary>
                {item.history.map((v) => (
                  <p key={v.version} className="job-manuscript">
                    第 {v.version} 版 · {stamp(v.savedAt)} 保存 · {timing(v)}
                    <br />
                    {v.intent}
                    {v.outline && (
                      <>
                        <br />
                        {v.outline.goal} · {v.outline.focus}
                        {v.outline.selection &&
                          (v.outline.deliverable ? " · 生成晨报" : " · 资料清单")}
                      </>
                    )}
                  </p>
                ))}
              </details>
            )}
          </section>
          {error && <Alert variant="warning">{error}</Alert>}
          <div className="job-actions">
            {!r && (
              <>
                <Button variant="secondary" onClick={() => compose({ draft: item })}>
                  修改草稿
                </Button>
                <Button variant="primary" onClick={() => compose({ draft: item, review: true })}>
                  核对安排
                </Button>
              </>
            )}
            {r?.status === "delivered" && (
              <Link className="desk-tool omm-link" to={"/artifacts/" + item.occurrence}>
                阅读成果
              </Link>
            )}
            {live(item) && r && r.dueAt > Date.now() && (
              <>
                {night && r.status === "scheduled" && (
                  <Button
                    disabled={busy}
                    variant="secondary"
                    onClick={() => void change(r.paused ? "resume" : "pause")}
                  >
                    {r.paused ? "继续检查" : "暂停检查"}
                  </Button>
                )}
                <Button disabled={busy} variant="danger-ghost" onClick={() => setConfirm(true)}>
                  结束委托
                </Button>
              </>
            )}
          </div>
          <Trail item={item} />
          {r && r.status !== "cancelled" && item.outline?.selection && (
            <EvidenceList item={item} api={api} />
          )}
          {confirm && (
            <ModalShell
              open
              title="结束委托"
              onClose={() => setConfirm(false)}
              footer={null}
              closable={!busy}
              width={420}
            >
              <ConfirmDialog
                title="确定提前结束吗？"
                description="保留原话和执行记录，停止后续检查与交付。"
                confirmText="确认结束"
                loading={busy}
                onCancel={() => setConfirm(false)}
                onConfirm={() => change("end")}
              />
            </ModalShell>
          )}
        </>
      )}
    </article>
  );
}
