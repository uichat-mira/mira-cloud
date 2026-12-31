import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Alert, Button, TextInput } from "../../components/mira-design/index.ts";

const receipt = z.object({
  status: z.enum(["scheduled", "ready", "cancelled", "delivered", "missing"]),
  deliveredAt: z.number().nullable(),
  body: z.string().nullable(),
  paused: z.boolean(),
  reason: z.string().nullable(),
  checks: z.array(z.object({ result: z.enum(["checked", "missed", "paused"]) })),
});
type RecordView = z.infer<typeof receipt>;
const labels = {
  scheduled: "等待检查",
  ready: "已备稿，等待交付",
  cancelled: "已结束",
  delivered: "已交付",
  missing: "截止时没有备稿",
};
const format = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function Overnight({ epoch, enabled }: { epoch: string; enabled: boolean }) {
  const [date, setDate] = useState(() =>
    new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
  );
  const [record, setRecord] = useState<RecordView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const dueAt = Date.parse(date + "T09:00:00+08:00");
  const id = "morning-" + date;
  const request = useCallback(
    async (action?: "schedule" | "pause" | "resume" | "end") => {
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      const signal = controller.signal;
      const headers = { "x-omm-request": "1", "x-omm-session": epoch };
      setRecord(null);
      setError("");
      setLoading(true);
      if (!Number.isFinite(dueAt)) {
        setError("请选择交付日期。");
        setLoading(false);
        return;
      }
      try {
        if (action) {
          const result = await fetch("/api/v1/briefings", {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            signal,
            redirect: "error",
            body: JSON.stringify({
              action,
              occurrence: id,
              ...(action === "schedule" ? { dueAt, content: { kind: "overnight" } } : {}),
            }),
          });
          if (!result.ok) throw new Error();
        }
        const response = await fetch("/api/v1/reports/" + id, {
          headers,
          signal,
          redirect: "error",
          cache: "no-store",
        });
        if (response.status === 404 && !action) return;
        if (!response.ok) throw new Error();
        const r = receipt.parse(await response.json());
        if (!signal.aborted) setRecord(r);
      } catch {
        if (!signal.aborted) setError("暂时无法确认结果，请刷新状态或重新核对托管资格。");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [dueAt, epoch, id],
  );
  useEffect(() => {
    void request();
    return () => pending.current?.abort();
  }, [request]);
  const tomorrow = new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 10);
  const live = record?.status === "scheduled" || record?.status === "ready";
  return (
    <section className="space-y-3 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">跨夜演练</h2>
        <Button variant="ghost" size="sm" disabled={loading} onClick={() => void request()}>
          刷新状态
        </Button>
      </div>
      <p className="text-sm text-text-secondary">
        上海时间前一晚 22:00 起每小时检查一次，08:55 备稿，09:00
        交付。仅记录演练时点，不读取外部数据。
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <TextInput
          label="交付日期"
          type="date"
          value={date}
          onChange={(v) => {
            setRecord(null);
            setDate(v);
          }}
          disabled={loading}
        />
        <Button variant="ghost" disabled={loading} onClick={() => setDate(tomorrow)}>
          明早
        </Button>
      </div>
      {error && <Alert variant="warning">{error}</Alert>}
      {loading ? (
        <p role="status">正在核对期次…</p>
      ) : record ? (
        <>
          <p role="status">
            {record.reason === "revoked"
              ? "授权失效，已结束"
              : record.paused && live
                ? "检查已暂停"
                : labels[record.status]}{" "}
            · 按时检查 {record.checks.filter((c) => c.result === "checked").length}/11 次
          </p>
          {record.deliveredAt !== null && <p>实际交付于 {format.format(record.deliveredAt)}</p>}
          {record.status === "delivered" && <p>{record.body}</p>}
          {live && enabled && (
            <div className="flex gap-2">
              {record.status === "scheduled" && (
                <Button
                  variant="secondary"
                  onClick={() => void request(record.paused ? "resume" : "pause")}
                >
                  {record.paused ? "继续检查" : "暂停检查"}
                </Button>
              )}
              <Button variant="danger-ghost" onClick={() => void request("end")}>
                结束本期
              </Button>
            </div>
          )}
        </>
      ) : (
        !error && (
          <>
            {!enabled ? (
              <p>确认离线托管后即可登记。</p>
            ) : dueAt <= Date.now() ? (
              <p>这一天没有演练记录。</p>
            ) : (
              <Button onClick={() => void request("schedule")}>登记本期演练</Button>
            )}
          </>
        )
      )}
    </section>
  );
}
