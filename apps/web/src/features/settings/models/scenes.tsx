import { useState } from "react";
import { Select } from "../../../components/mira-design";
import {
  bindingOf,
  roleIds,
  roleNames,
  target,
  type Binding,
  type Policy,
  type Role,
} from "./contract";
import { EditDialog, type EditorProps } from "./editors";

const sceneOptions = roleIds.map((value) => ({ value, label: roleNames[value] }));
const bindingId = (binding: Binding | null) =>
  binding ? JSON.stringify([binding.providerId, binding.modelId]) : "";
export const purposes = {
  chat: {
    title: "私人对话",
    flag: "allowChat",
    scope: "处理本次消息和最近最多六轮对话。修改模型设置后，历史消息不再自动发送。",
  },
  plan: {
    title: "委托起草",
    flag: "allowPlanning",
    scope: "处理你的原话、补充说明和你选择引用的成果摘录。",
  },
  brief: {
    title: "晨报撰写",
    flag: "allowBriefing",
    scope: "按已确认的委托，在后台处理关注重点、标题和必要摘要，可能包含邮件主题或设备状态。",
  },
} as const;
export const scenes = ["chat", "plan", "brief"] as const;
export function SceneEditor(props: EditorProps) {
  const { current, save } = props;
  const [policy, update] = useState<Policy>(() => ({
    roles: current.roles,
    routes: current.routes,
    allowChat: current.allowChat,
    allowPlanning: current.allowPlanning,
    allowBriefing: current.allowBriefing,
  }));
  const options = current.providers.flatMap((p) =>
    p.models.map((model) => {
      const binding = { providerId: p.id, modelId: model.id };
      return { binding, value: bindingId(binding), label: p.name + " · " + model.id };
    }),
  );
  function assign(changes: Partial<Policy>) {
    const next = { ...policy, ...changes };
    for (const scene of scenes) {
      if (
        policy.routes[scene] !== next.routes[scene] ||
        bindingId(bindingOf(policy, scene)) !== bindingId(bindingOf(next, scene))
      ) {
        next[purposes[scene].flag] = false;
      }
    }
    update(next);
  }
  return (
    <EditDialog {...props} title="场景分配" action="保存分配" submit={() => save(policy)}>
      <p className="text-text-secondary">
        同一模型可承担多个角色。选定角色后，分别确认可以交给它的资料。
      </p>
      {roleIds.map((key) => (
        <Select
          key={key}
          label={roleNames[key]}
          value={bindingId(policy.roles[key])}
          options={[{ value: "", label: "未分配" }, ...options]}
          onChange={(v) =>
            assign({
              roles: {
                ...policy.roles,
                [key]: options.find((o) => o.value === v)?.binding ?? null,
              },
            })
          }
        />
      ))}
      {scenes.map((scene) => {
        const { title, flag, scope } = purposes[scene];
        const binding = bindingOf(policy, scene);
        const provider = current.providers.find((p) => p.id === binding?.providerId);
        const enabled = !!provider && current.endpoints.includes(provider.baseUrl);
        return (
          <section key={scene} className="space-y-2 border-t border-border pt-4">
            <Select
              label={title}
              value={policy.routes[scene]}
              options={sceneOptions}
              onChange={(v) => {
                const role: Role | undefined = roleIds.find((r) => r === v);
                if (role) assign({ routes: { ...policy.routes, [scene]: role } });
              }}
            />
            <div className="break-all text-xs text-text-secondary">
              {target(current.providers, binding)}
              {provider && <span className="block">{provider.baseUrl}</span>}
            </div>
            <label className="flex min-h-11 items-start gap-2 py-2">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                aria-label={"允许" + title}
                disabled={!enabled}
                checked={policy[flag]}
                onChange={(e) => update({ ...policy, [flag]: e.target.checked })}
              />
              <span>
                允许{title}
                <span className="mt-1 block text-xs leading-5 text-text-secondary">{scope}</span>
              </span>
            </label>
          </section>
        );
      })}
      <p className="text-xs text-text-secondary">
        更换目标需重新确认。不可用时不会自动改用其他服务商，原晨报委托只交付资料清单。
      </p>
    </EditDialog>
  );
}
