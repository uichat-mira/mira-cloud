import { Cable, Plus } from "lucide-react";
import { Alert, Button } from "../../../components/mira-design";
import type { CatalogItem, Entry, Provider, Settings } from "./contract";
import type { useModels } from "./use-models";

export type ProviderDialog =
  | { kind: "provider"; provider?: Provider }
  | { kind: "model"; provider: Provider; model?: Entry; found?: CatalogItem }
  | { kind: "clear"; stale: Provider[] }
  | { kind: "remove"; provider: Provider; model?: Entry }
  | { kind: "test"; provider: Provider; model: Entry };

type Props = Pick<ReturnType<typeof useModels>, "pending" | "available" | "discover"> & {
  current: Settings;
  stale: Provider[];
  open: (dialog: ProviderDialog) => void;
};

export function ProviderList({ current, pending, available, discover, open, stale }: Props) {
  const busy = !!pending || stale.length > 0;
  return (
    <section aria-labelledby="provider-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="provider-title">
          <Cable size={18} />
          服务商
        </h2>
        <Button
          disabled={busy || !current.endpoints.length || current.providers.length >= 8}
          onClick={() => open({ kind: "provider" })}
        >
          <Plus size={16} />
          添加服务商
        </Button>
      </div>
      <p className="text-sm text-text-secondary">
        OpenAI 兼容 · Chat Completions，需支持流式响应、JSON Schema 和用量统计。
      </p>
      {!current.endpoints.length ? (
        <p role="alert">此空间尚无可用地址。</p>
      ) : (
        !current.providers.length && (
          <p className="text-sm">先添加服务商，再选择模型。保存设置和读取列表都不会调用模型。</p>
        )
      )}
      {stale.length > 1 && (
        <Alert variant="warning">
          {stale.length} 个服务商的地址已停用。请等待地址恢复，或移除这些服务商后再保存新设置。
          <Button
            variant="danger-ghost"
            disabled={!!pending}
            onClick={() => open({ kind: "clear", stale })}
          >
            移除不可用服务商
          </Button>
        </Alert>
      )}
      {current.providers.map((p) => {
        const full = p.models.length >= 32;
        const availableHere = current.endpoints.includes(p.baseUrl);
        const locked = !!pending || stale.length > 1 || (stale.length === 1 && availableHere);
        return (
          <article key={p.id} aria-label={p.name} className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <div className="min-w-0">
                <h3 className="break-all font-medium">{p.name}</h3>
                <p className="break-all text-xs text-text-secondary">
                  {p.baseUrl} · {p.hasApiKey ? "密钥已保存" : "未填写密钥"}
                </p>
              </div>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={locked || !current.endpoints.length}
                  onClick={() => open({ kind: "provider", provider: p })}
                >
                  编辑服务商
                </Button>
                <Button
                  variant="danger-ghost"
                  size="sm"
                  disabled={locked}
                  onClick={() => open({ kind: "remove", provider: p })}
                >
                  移除服务商
                </Button>
              </div>
            </div>
            {!availableHere && (
              <Alert variant="warning">
                {stale.length > 1
                  ? "当前地址不可用。"
                  : "当前地址不可用，请先更换地址或移除服务商。"}
              </Alert>
            )}
            {p.models.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-x-2 border-l-2 border-primary/40 pl-3"
              >
                <div className="min-w-0">
                  <div className="break-all font-mono text-sm">{m.id}</div>
                  <p className="text-xs text-text-secondary">
                    上下文 {m.context} · 输出 {m.output} tokens
                  </p>
                  <p className="text-xs text-text-secondary">
                    输入 ¥{m.inputPrice} · 输出 ¥{m.outputPrice} / 百万 tokens
                  </p>
                </div>
                <div className="flex flex-wrap">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!availableHere || !!pending}
                    onClick={() => open({ kind: "test", provider: p, model: m })}
                  >
                    测试连接
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => open({ kind: "model", provider: p, model: m })}
                  >
                    编辑
                  </Button>
                  <Button
                    variant="danger-ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => open({ kind: "remove", provider: p, model: m })}
                  >
                    移除
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy || full || !availableHere}
                onClick={() => void discover(p.id)}
              >
                读取模型列表
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || full || !availableHere}
                onClick={() => open({ kind: "model", provider: p })}
              >
                手动添加
              </Button>
            </div>
            {available?.providerId === p.id && available.models.length > 0 && (
              <ul
                aria-label="可选模型"
                className="max-h-64 divide-y divide-border overflow-y-auto rounded-ui-control bg-surface-secondary px-3"
              >
                {available.models.map((m) => {
                  const exists = p.models.some((e) => e.id === m.id);
                  return (
                    <li key={m.id} className="flex items-center justify-between gap-2 py-1">
                      <span className="min-w-0 break-all text-sm">{m.id}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || exists || full}
                        onClick={() => open({ kind: "model", provider: p, found: m })}
                      >
                        {exists ? "已添加" : "添加"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </article>
        );
      })}
      {pending === "discover" && <p role="status">正在读取模型列表…</p>}
    </section>
  );
}
