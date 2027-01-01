import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen } from "lucide-react";
import { Button } from "../../components/mira-design/Button";
import { ModalShell } from "../../components/mira-design/Modal";
import {
  chinaDate,
  tomorrow,
  timing,
  title,
  message,
  type DeskClient,
  type Draft,
  type Work,
} from "./client";

export type Editor = {
  initialText?: string;
  manual?: boolean;
  draft?: Work;
  source?: Work;
  review?: boolean;
};
const modes = [
  ["soon", "两分钟后"],
  ["once", "指定时间"],
  ["overnight", "明早九点"],
] as const;
export type ComposeProps = {
  isolated?: boolean;
  editor: Editor;
  api: DeskClient;
  hosted: boolean;
  authorize: () => void;
  close: (id?: string) => void;
};
export function Compose({
  isolated = true,
  editor: { draft, source, initialText, review = false },
  api,
  hosted,
  authorize,
  close,
}: ComposeProps) {
  const [plan, setPlan] = useState<Draft>(() => ({
    occurrence: draft?.occurrence ?? "work-" + crypto.randomUUID(),
    version: draft?.version ?? 0,
    sourceId: source?.occurrence ?? draft?.sourceId ?? null,
    intent: draft?.intent ?? initialText ?? "",
    intervalHours: draft?.intervalHours ?? 1,
    timing: draft?.timing ?? "soon",
    deadline: draft?.deadline ?? null,
  }));
  const [checking, setChecking] = useState(review);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(draft?.version ?? 0);
  const previous = useRef<Draft | undefined>(draft ? plan : undefined);
  const version = useRef(plan.version);
  const pending = useRef(Promise.resolve());
  const alive = useRef(true);
  const night = plan.timing === "overnight";
  const valid = plan.intent.trim().length > 0 && (plan.timing === "soon" || !!plan.deadline);
  const expired = plan.deadline !== null && plan.deadline <= Date.now();
  const update = (next: Partial<Draft>) => {
    setError("");
    setPlan({ ...plan, ...next });
  };
  // Autosave and final confirmation share the same revision queue.
  const save = useCallback(
    (value: Draft) => {
      const write = pending.current.then(async () => {
        if (previous.current === value) return;
        const v = await api.save({ ...value, version: version.current });
        previous.current = value;
        version.current = v;
        if (alive.current) {
          setSaved(v);
          setError("");
        }
      });
      pending.current = write.catch((e) => {
        if (alive.current) setError(message(e));
      });
      return write;
    },
    [api],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!valid || working || checking || previous.current === plan) return;
    const flush = () =>
      void save(plan).catch(() => {
        // The revision queue reports failures while the editor is still mounted.
      });
    const hide = () => {
      if (document.hidden) flush();
    };
    const timer = setTimeout(flush, 500);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", flush);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", flush);
    };
  }, [valid, plan, working, checking, save]);
  async function proceed(action: "save" | "review" | "submit") {
    if (working || !valid) return;
    setWorking(true);
    setError("");
    try {
      await save(plan);
      if (!alive.current) return;
      if (action === "save") {
        close();
        return;
      }
      if (plan.deadline !== null && plan.deadline <= Date.now()) {
        setError("交付时间已过，请返回修改。");
        return;
      }
      if (action === "review") {
        setChecking(true);
        return;
      }
      if (!hosted) {
        authorize();
        return;
      }
      await api.control("confirm", plan.occurrence, version.current);
      if (alive.current) close(plan.occurrence);
    } catch (e) {
      if (alive.current) setError(message(e));
    } finally {
      if (alive.current) setWorking(false);
    }
  }
  const exit = () => {
    if (!working) {
      if (valid && !checking) void proceed("save");
      else close();
    }
  };
  return (
    <ModalShell
      open
      title={checking ? "核对这份委托" : source ? "用这份成果继续" : "交代新工作"}
      onClose={exit}
      closable={!working}
      width={510}
      bodyClassName="desk-panel job-create"
      footer={
        <>
          <Button
            variant="outline"
            disabled={working}
            onClick={checking ? () => setChecking(false) : exit}
          >
            {checking ? "返回修改" : valid ? "保存草稿" : "取消"}
          </Button>
          <Button
            variant="primary"
            disabled={working || !valid || expired}
            onClick={() => void proceed(checking ? "submit" : "review")}
          >
            {working
              ? "正在保存…"
              : !checking
                ? "核对安排"
                : hosted
                  ? "确认并交代"
                  : "先确认离线托管"}
          </Button>
        </>
      }
    >
      {source && (
        <div className="job-source">
          <strong>
            <BookOpen size={16} />
            {title(source.outline?.goal || source.intent)} · 第 {source.version} 版
          </strong>
          <small>关联这份成果，原委托保持不变。</small>
        </div>
      )}
      {checking ? (
        <>
          <h3 className="job-manuscript">{plan.intent.trim()}</h3>
          <ul>
            <li>{timing(plan)} · 上海时间</li>
            <li>
              {night
                ? "前一晚 22:00 至 08:00 只记录执行时间，08:55 根据实际覆盖备稿。未赶上的时点会标记为错过。"
                : "只做一次，按时将这段原文送至「成果」。"}
            </li>
            <li>
              只在你的私人空间交付，不联网采集、不外发、不计费。
              {isolated && "关掉页面后，请让 Mac 保持运行。"}
            </li>
          </ul>
          <p>
            {hosted
              ? "确认后按第 " + saved + " 版执行。"
              : "先到 Mira ID 确认关页后继续工作。草稿已保存，回来后再确认交代。"}
          </p>
        </>
      ) : (
        <>
          <label>
            你想让我记下什么？
            <textarea
              className="desk-input"
              rows={4}
              maxLength={2000}
              value={plan.intent}
              disabled={working}
              onChange={(e) => update({ intent: e.target.value })}
              placeholder="例如，出门前记得带钥匙、充电器和工牌。"
            />
          </label>
          <fieldset disabled={working}>
            <legend>什么时候交给你？</legend>
            <div className="job-period omm-period">
              {modes.map(([kind, name]) => (
                <button
                  key={kind}
                  aria-pressed={plan.timing === kind}
                  onClick={() =>
                    update({
                      intervalHours: kind === "overnight" ? plan.intervalHours : 1,
                      timing: kind,
                      deadline:
                        kind === "soon"
                          ? null
                          : kind === "overnight"
                            ? Date.parse(tomorrow() + "T09:00:00+08:00")
                            : Math.ceil((Date.now() + 900000) / 60000) * 60000,
                    })
                  }
                >
                  {name}
                </button>
              ))}
            </div>
            {night && (
              <div className="job-period omm-hours" role="group" aria-label="检查节奏">
                {([1, 2] as const).map((hours) => (
                  <button
                    key={hours}
                    aria-pressed={hours === plan.intervalHours}
                    onClick={() => update({ intervalHours: hours })}
                  >
                    {hours === 1 ? "每小时 · 11 次" : "每两小时 · 6 次"}
                  </button>
                ))}
              </div>
            )}
            {plan.timing === "once" && (
              <label>
                交付时间 · 上海
                <input
                  className="desk-input"
                  type="datetime-local"
                  value={plan.deadline ? chinaDate(plan.deadline) : ""}
                  onChange={(e) =>
                    update({
                      deadline: e.target.value ? Date.parse(e.target.value + ":00+08:00") : null,
                    })
                  }
                />
              </label>
            )}
          </fieldset>
          <p>
            {night
              ? "按所选节奏记录夜间运行情况，明早九点交付检查摘要。"
              : "我会把你的原话准时送到「成果」，你可以先关掉页面。"}
          </p>
          <small role="status">
            {saved > 0 && previous.current === plan ? "第 " + saved + " 版已保存" : "仅自己可见"} ·
            按时执行，不采集资料或调用模型
          </small>
        </>
      )}
      {expired && <p role="alert">时间已过，请重新选择交付时间。</p>}
      {error && <p role="alert">{error}</p>}
    </ModalShell>
  );
}
