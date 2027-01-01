import { useId, useState, type ReactNode } from "react";
import { Alert, Button, Input, ModalShell, Select } from "../../../components/mira-design";
import {
  changeProvider,
  type CatalogItem,
  type Entry,
  type NewKey,
  type Provider,
  type Settings,
  type Update,
} from "./contract";

export type EditorProps = {
  current: Settings;
  save: (change: Update, key?: NewKey) => void;
  close: () => void;
  busy: boolean;
  warning: string | undefined;
};

export function EditDialog({
  title,
  children,
  warning,
  busy,
  close,
  submit,
  action = "保存",
  danger = false,
}: Pick<EditorProps, "warning" | "busy" | "close"> & {
  title: string;
  children: ReactNode;
  submit: () => void;
  action?: string;
  danger?: boolean;
}) {
  const id = useId();
  return (
    <ModalShell
      open
      width={528}
      title={title}
      closable={!busy}
      maskClosable={false}
      closeLabel="关闭"
      onClose={close}
      bodyClassName="model-form"
      footer={
        <>
          <Button size="lg" variant="ghost" onClick={close} disabled={busy}>
            取消
          </Button>
          <Button
            size="lg"
            type="submit"
            form={id}
            disabled={busy}
            variant={danger ? "danger" : "primary"}
          >
            {busy ? "处理中…" : action}
          </Button>
        </>
      }
    >
      <form
        id={id}
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) submit();
        }}
      >
        <fieldset className="min-w-0 space-y-4" disabled={busy}>
          {children}
          {warning && <Alert variant="warning">{warning}</Alert>}
        </fieldset>
      </form>
    </ModalShell>
  );
}

export function ProviderEditor({
  provider: p,
  ...props
}: EditorProps & { provider?: Provider | undefined }) {
  const { current, save } = props;
  const [name, setName] = useState(p?.name ?? "");
  const [endpoint, select] = useState(p?.baseUrl ?? current.endpoints[0] ?? "");
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const changed = Boolean(p && p.baseUrl !== endpoint);
  const retain = p?.hasApiKey && !changed;
  function submit() {
    setError("");
    const label = name.trim();
    if (!label || label.length > 48 || /[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(label))
      return setError("服务商名称需要 1 至 48 个可见字符。");
    if (current.providers.some((other) => other.name === label && other.id !== p?.id))
      return setError("此名称已使用，请换个名称以区分连接。");
    if (!current.endpoints.includes(endpoint)) return setError("请从允许的地址中选择一个。");
    if ((key || !retain) && !/^[!-~]{8,512}$/.test(key))
      return setError("请填写 8 至 512 位密钥，只支持不含空格的英文、数字和符号。");
    const id = p?.id ?? crypto.randomUUID();
    const entry = {
      id,
      name: label,
      baseUrl: endpoint,
      models: changed ? [] : (p?.models ?? []),
      hasApiKey: true,
    };
    save(
      changeProvider(current, id, entry, changed || !!key),
      key ? { providerId: id, apiKey: key } : undefined,
    );
    setKey("");
  }
  return (
    <EditDialog
      {...props}
      title={p ? "编辑服务商" : "添加服务商"}
      warning={error || props.warning}
      submit={submit}
    >
      <Input label="服务商名称" value={name} onChange={setName} placeholder="为这条连接取个名字" />
      <Select
        label="服务地址"
        options={current.endpoints.map((value) => ({ value, label: value }))}
        value={endpoint}
        onChange={(value) => {
          select(value);
          setKey("");
          setError("");
        }}
      />
      <Input
        label="API Key"
        type="password"
        autoComplete="new-password"
        value={key}
        onChange={setKey}
        placeholder={retain ? "已加密保存，留空沿用当前密钥" : "填写此服务地址的专用密钥"}
      />
      <p className="text-xs leading-5 text-text-secondary">
        密钥在服务端加密保存，无法从此处查看。
        {endpoint.startsWith("http://127.0.0.1:") && "本机服务无需认证时，填入 local-only。"}
      </p>
      {changed ? (
        <Alert variant="warning">
          更换地址会清空此服务商的模型和分配，需填写新密钥并重新确认数据使用范围。
        </Alert>
      ) : p && key ? (
        <Alert variant="warning">更换密钥后，请在场景分配中重新允许对应的数据处理。</Alert>
      ) : null}
    </EditDialog>
  );
}

const validPrice = (s: string, local: boolean) =>
  /^\d+(\.\d{1,3})?$/.test(s) && Number(s) <= 1000 && (local || Number(s) > 0);
export function ModelEditor({
  provider,
  model,
  found,
  ...props
}: EditorProps & {
  provider: Provider;
  model?: Entry | undefined;
  found?: CatalogItem | undefined;
}) {
  const { current, save } = props;
  const local = provider.baseUrl.startsWith("http://127.0.0.1:");
  const [id, setId] = useState(model?.id ?? found?.id ?? "");
  const initialContext = Math.min(found?.context ?? 4096, 32768);
  const [windowSize, setWindow] = useState(String(model?.context ?? initialContext));
  const [output, setOutput] = useState(
    String(model?.output ?? Math.min(found?.output ?? 384, 2048, Math.floor(initialContext / 2))),
  );
  const [inRate, setIn] = useState(String(model?.inputPrice ?? (local ? 0 : "")));
  const [outRate, setOut] = useState(String(model?.outputPrice ?? (local ? 0 : "")));
  const [error, setError] = useState("");
  function submit() {
    setError("");
    const name = id.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/.test(name))
      return setError("模型 ID 需以英文字母或数字开头，长度不超过 96 位。");
    if (!model && provider.models.some((m) => m.id === name))
      return setError("此服务商下已有这个模型。");
    if (!/^\d+$/.test(windowSize) || Number(windowSize) < 2048 || Number(windowSize) > 32768)
      return setError("上下文应为 2,048 至 32,768 之间的整数。");
    if (
      !/^\d+$/.test(output) ||
      Number(output) < 64 ||
      Number(output) > Math.min(2048, Number(windowSize) / 2)
    )
      return setError("输出应为 64 至 2,048 之间的整数，且不超过上下文的一半。");
    if (!validPrice(inRate, local) || !validPrice(outRate, local))
      return setError(
        "请填写" + (local ? "非负" : "大于零的") + "单价，最高 1,000 元，最多保留 3 位小数。",
      );
    const entry = {
      id: name,
      context: Number(windowSize),
      output: Number(output),
      inputPrice: Number(inRate),
      outputPrice: Number(outRate),
    };
    const models = model
      ? provider.models.map((m) => (m.id === model.id ? entry : m))
      : [...provider.models, entry];
    save(changeProvider(current, provider.id, { ...provider, models }));
  }
  return (
    <EditDialog
      {...props}
      title={model ? "编辑模型" : "添加模型"}
      warning={error || props.warning}
      submit={submit}
    >
      <p className="break-all text-text-secondary">
        {provider.name} · {provider.baseUrl}
      </p>
      <Input
        label="模型 ID"
        value={id}
        onChange={setId}
        disabled={!!model}
        placeholder="服务商使用的完整模型 ID"
      />
      <div className="grid grid-cols-2 gap-3">
        <Input label="上下文上限" type="number" value={windowSize} onChange={setWindow} />
        <Input label="单次输出上限" type="number" value={output} onChange={setOutput} />
      </div>
      <p className="text-xs leading-5 text-text-secondary">
        单位为 tokens。上下文包含输入与输出。
        {!local && "远端调用按完整上下文预留额度，完成后按返回用量结算。"}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Input label="输入单价" type="number" step="0.001" value={inRate} onChange={setIn} />
        <Input label="输出单价" type="number" step="0.001" value={outRate} onChange={setOut} />
      </div>
      <p className="text-xs leading-5 text-text-secondary">
        人民币元 / 百万 tokens。仅用于估算，实际收费以服务商账单为准。
      </p>
    </EditDialog>
  );
}

export function BudgetEditor(props: EditorProps) {
  const { current, save } = props;
  const [tokens, setTokens] = useState(String(current.tokenLimit));
  const [money, setMoney] = useState(String(current.moneyLimit / 1e6));
  const [error, setError] = useState("");
  function submit() {
    setError("");
    if (!/^\d+$/.test(tokens) || Number(tokens) > current.hostTokenLimit)
      return setError("Token 额度需为非负整数，且不能超过空间上限。");
    if (!/^\d+(\.\d{1,6})?$/.test(money) || Number(money) > 1000)
      return setError("请填写 0 至 1,000 元的预算，最多保留 6 位小数。");
    save({ tokenLimit: Number(tokens), moneyLimit: Math.round(Number(money) * 1e6) });
  }
  return (
    <EditDialog {...props} title="调整月预算" submit={submit} warning={error || props.warning}>
      <Input label="每月 Token 额度" type="number" value={tokens} onChange={setTokens} />
      <p className="text-xs text-text-secondary">
        空间上限 {current.hostTokenLimit.toLocaleString("zh-CN")} tokens。填 0 暂停新推理。
      </p>
      <Input
        label="每月费用上限（元）"
        type="number"
        step="0.000001"
        value={money}
        onChange={setMoney}
      />
      <p className="text-xs leading-5 text-text-secondary">
        按上海自然月计。对话、起草、撰写和连接测试共享预算，按当前模型单价估算。任一额度不足即停止新调用。
      </p>
    </EditDialog>
  );
}
