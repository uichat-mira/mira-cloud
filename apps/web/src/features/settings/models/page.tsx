import { useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, CircleDollarSign, RefreshCw, Route } from "lucide-react";
import { Alert, Button } from "../../../components/mira-design";
import { MonthlyUsage } from "../../account/account";
import { bindingOf, changeProvider, reconcileProviders, roleNames, target } from "./contract";
import { BudgetEditor, EditDialog, ModelEditor, ProviderEditor, type EditorProps } from "./editors";
import { ProviderList, type ProviderDialog } from "./provider-list";
import { SceneEditor, scenes } from "./scenes";
import { useModels } from "./use-models";
import "./models.css";

type Dialog = ProviderDialog | { kind: "scenes" | "budget" };

function Editor({
  dialog,
  test,
  ...props
}: EditorProps & { dialog: Dialog; test: (p: string, m: string) => void }) {
  const { current, save } = props;
  switch (dialog.kind) {
    case "provider":
      return <ProviderEditor {...props} provider={dialog.provider} />;
    case "model":
      return (
        <ModelEditor
          {...props}
          provider={dialog.provider}
          model={dialog.model}
          found={dialog.found}
        />
      );
    case "budget":
      return <BudgetEditor {...props} />;
    case "scenes":
      return <SceneEditor {...props} />;
    case "clear": {
      const keep = current.providers.filter((p) => current.endpoints.includes(p.baseUrl));
      return (
        <EditDialog
          {...props}
          title="移除不可用服务商"
          action="确认移除"
          danger
          submit={() => save(reconcileProviders(current, keep))}
        >
          <p className="break-all">
            将移除「{dialog.stale.map((p) => p.name).join("」「")}」以及对应的密钥和模型。
            关联场景将停用，已记录用量会保留。
          </p>
        </EditDialog>
      );
    }
    case "remove": {
      const { provider, model } = dialog;
      const next = model
        ? { ...provider, models: provider.models.filter((m) => m.id !== model.id) }
        : null;
      return (
        <EditDialog
          {...props}
          title={model ? "移除模型" : "移除服务商"}
          action="确认移除"
          danger
          submit={() => save(changeProvider(current, provider.id, next))}
        >
          <p className="break-all">
            移除「{provider.name}
            {model && " · " + model.id}」{!model && "及其密钥和模型"}
            后，关联的场景将停用。已记录用量会保留。
          </p>
        </EditDialog>
      );
    }
    case "test": {
      const { provider, model } = dialog;
      return (
        <EditDialog
          {...props}
          title="测试连接"
          action="开始测试"
          submit={() => test(provider.id, model.id)}
        >
          <p className="break-all">
            {provider.name} · {model.id}
            <br />
            {provider.baseUrl}
          </p>
          <p>
            向该模型发送一次固定测试内容，检查结构化响应和用量。不会发送私人资料，测试计入月度额度。
          </p>
          <p className="text-text-secondary">
            输入 ¥{model.inputPrice}，输出 ¥{model.outputPrice} / 百万
            tokens。费用按设置的单价估算。
          </p>
        </EditDialog>
      );
    }
  }
}

export default function ModelSettings({ epoch, expired }: { epoch: string; expired: () => void }) {
  const { current, available, pending, notice, dismiss, load, save, discover, test } = useModels(
    epoch,
    expired,
  );
  const [dialog, setDialog] = useState<Dialog>();
  const busy = !!pending;
  const stale = current?.providers.filter((p) => !current.endpoints.includes(p.baseUrl)) ?? [];
  const open = (next?: Dialog) => {
    dismiss();
    setDialog(next);
  };
  const close = () => open();
  const finished = (ok: boolean) => {
    if (ok) setDialog(undefined);
  };
  const active = current && dialog;
  return (
    <div className="model-center mx-auto max-w-3xl pt-4 pb-8">
      <Link to="/settings/general" className="desk-tool">
        <ArrowLeft />
        返回设置
      </Link>
      <header className="mb-4 mt-2 flex items-center justify-between gap-3">
        <h1 className="font-serif text-2xl">模型与推理</h1>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            close();
            void load();
          }}
        >
          <RefreshCw size={15} />
          刷新
        </Button>
      </header>
      {notice && !active && (
        <Alert onClose={dismiss} variant={notice.warning ? "warning" : "success"}>
          {notice.message}
        </Alert>
      )}
      {pending === "load" && <p role="status">正在读取模型设置…</p>}
      {current && (
        <>
          <ProviderList
            current={current}
            stale={stale}
            pending={pending}
            available={available}
            discover={discover}
            open={open}
          />
          <section aria-labelledby="scene-title">
            <div className="flex items-center justify-between gap-2">
              <h2 id="scene-title">
                <Route size={18} />
                场景分配
              </h2>
              <Button
                variant="outline"
                disabled={busy || !!stale.length || !current.providers.some((p) => p.models.length)}
                onClick={() => open({ kind: "scenes" })}
              >
                分配模型
              </Button>
            </div>
            {scenes.map((s) => {
              const allow = s === "plan" ? current.allowPlanning : current.allowBriefing;
              return (
                <div key={s} className="flex flex-wrap justify-between gap-2 text-sm">
                  <span>
                    {s === "plan" ? "委托起草" : "晨报撰写"} · {roleNames[current.routes[s]]}
                  </span>
                  <span className="break-all text-text-secondary">
                    {allow ? target(current.providers, bindingOf(current, s)) : "未启用"}
                  </span>
                </div>
              );
            })}
          </section>
          <section aria-label="额度与用量">
            <div className="flex items-center justify-between gap-2">
              <h2>
                <CircleDollarSign size={18} />
                额度与用量
              </h2>
              <Button
                variant="outline"
                disabled={busy || !!stale.length}
                onClick={() => open({ kind: "budget" })}
              >
                调整月预算
              </Button>
            </div>
            <MonthlyUsage usage={current.usage} />
          </section>
          {dialog && (
            <Editor
              current={current}
              dialog={dialog}
              busy={busy}
              warning={notice?.warning ? notice.message : undefined}
              close={close}
              save={(change, key) => void save(change, key)?.then(finished)}
              test={(p, m) => void test(p, m)?.then(finished)}
            />
          )}
        </>
      )}
    </div>
  );
}
