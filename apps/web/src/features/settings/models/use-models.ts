import { useCallback, useEffect, useRef, useState } from "react";
import {
  catalog,
  payload,
  probe,
  settings,
  type CatalogItem,
  type NewKey,
  type Settings,
  type Update,
} from "./contract";

type Action =
  | { kind: "load" }
  | { kind: "save"; body: ReturnType<typeof payload> }
  | { kind: "discover"; body: { revision: number; providerId: string } }
  | {
      kind: "probe";
      body: { revision: number; providerId: string; modelId: string; requestId: string };
    };

type Notice = { warning: boolean; message: string };

function failure(kind: Action["kind"], status?: number) {
  if (status === 409) return "设置已变化。请重新读取，再核对本次修改。";
  if (status === 429) return "本月可用额度不足，请刷新并核对预算和用量。";
  if (status === 400) return "请核对服务商、密钥和模型参数。";
  if (kind === "discover") return "未能读取列表。请核对服务地址和密钥，也可以手动添加模型。";
  if (kind === "probe")
    return "未能确认测试结果，可能已预留额度。请刷新用量，再核对密钥、模型 ID 和协议支持。";
  return "暂时无法确认结果，请重新读取后核对。";
}

export function useModels(epoch: string, expired: () => void) {
  const [current, setCurrent] = useState<Settings>();
  const [notice, tell] = useState<Notice>();
  const [pending, setPending] = useState<Action["kind"]>();
  const [available, setAvailable] = useState<{ providerId: string; models: CatalogItem[] }>();
  const active = useRef<AbortController | null>(null);

  const perform = useCallback(
    async (action: Action) => {
      if (active.current) return false;
      const stop = new AbortController();
      active.current = stop;
      const { kind } = action;
      const url = "/api/v1/models" + (kind === "load" || kind === "save" ? "" : "/" + kind);
      const report = (status?: number) => {
        if (stop.signal.aborted) return;
        // Neither a write nor a metered test can be retried safely after an
        // ambiguous result. Require a fresh snapshot before another attempt.
        if (status === 409 || (kind !== "discover" && status !== 400)) setCurrent(undefined);
        tell({ warning: true, message: failure(kind, status) });
      };
      setPending(kind);
      tell(undefined);
      if (kind !== "probe") setAvailable(undefined);
      try {
        const response = await fetch(url, {
          method: kind === "load" ? "GET" : "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: {
            "x-omm-session": epoch,
            "x-omm-request": "1",
            ...(kind === "load" ? {} : { "content-type": "application/json" }),
          },
          signal: AbortSignal.any([
            stop.signal,
            AbortSignal.timeout(kind === "probe" ? 35000 : 16000),
          ]),
          ...(action.kind === "load" ? {} : { body: JSON.stringify(action.body) }),
        });
        if (stop.signal.aborted) return false;
        if (response.status === 401) {
          expired();
          return false;
        }
        if (!response.ok) {
          report(response.status);
          return false;
        }
        const data: unknown = await response.json();
        if (stop.signal.aborted) return false;
        if (action.kind === "discover") {
          const { models } = catalog.parse(data);
          setAvailable({ providerId: action.body.providerId, models });
          if (!models.length) tell({ warning: false, message: "未发现可用模型，可手动添加。" });
        } else if (kind === "probe") {
          const { input, output, usage } = probe.parse(data);
          setCurrent((last) => last && { ...last, usage });
          tell({
            warning: false,
            message: "连接测试通过 · 输入 " + input + " / 输出 " + output + " tokens，已计入用量。",
          });
        } else {
          setCurrent(settings.parse(data));
          if (kind === "save") tell({ warning: false, message: "已保存到当前私人空间。" });
        }
        return true;
      } catch {
        report();
        return false;
      } finally {
        if (active.current === stop) {
          active.current = null;
          setPending(undefined);
        }
      }
    },
    [epoch, expired],
  );
  useEffect(() => {
    void perform({ kind: "load" });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [perform]);

  return {
    current,
    available,
    pending,
    notice,
    dismiss: () => tell(undefined),
    load: () => perform({ kind: "load" }),
    save: (update: Update, key?: NewKey) =>
      current && perform({ kind: "save", body: payload(current, update, key) }),
    discover: (providerId: string) =>
      current && perform({ kind: "discover", body: { revision: current.revision, providerId } }),
    test: (providerId: string, modelId: string) =>
      current &&
      perform({
        kind: "probe",
        body: { revision: current.revision, providerId, modelId, requestId: crypto.randomUUID() },
      }),
  };
}
