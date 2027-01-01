import { readScope } from "./sources";
import { useState } from "react";
import { Clock3, Feather, LockKeyhole } from "lucide-react";
import { chinaDate, timing, tomorrow, type Candidate } from "./client";

export function boundary({ outline: { kind, selection } }: Candidate) {
  if (kind === "research" && !selection)
    return "还未指定可读取的来源。可先保存方案，不会自动执行。";
  if (kind === "external") return "涉及对外操作。当前只能保存草稿，未授予发送、修改或付款权限。";
  if (kind === "unclear") return "目标还不明确，请先补充。";
  return "";
}
export function blocked(plan: Candidate) {
  return Boolean(
    boundary(plan) ||
    plan.outline.question ||
    plan.timing === "pending" ||
    (plan.deadline !== null && plan.deadline <= Date.now()) ||
    (plan.outline.selection
      ? plan.timing !== "soon" && plan.timing !== "overnight"
      : (plan.outline.kind === "night") !== (plan.timing === "overnight")),
  );
}
export function limits(plan: Candidate, writer?: string) {
  if (plan.outline.selection)
    return readScope(plan.outline.selection, plan.outline.deliverable, writer);
  return (
    boundary(plan) ||
    (plan.outline.kind === "night"
      ? "只统计运行检查按时、跳过和错过的次数。08:55 备稿，09:00 送至私人「成果」。"
      : "只将上方正文送到私人「成果」，不执行文字里的其他操作，无设备推送。")
  );
}

export function PlanTerms({
  writer,
  plan,
  change,
}: {
  plan: Candidate;
  writer?: string | undefined;
  change: (value: Candidate) => void;
}) {
  const { outline, deadline } = plan;
  const night = outline.kind === "night" || (!!outline.selection && plan.timing === "overnight");
  const local = night || outline.kind === "note";
  const [editing, edit] = useState(false);
  const expired = deadline !== null && deadline <= Date.now();
  return (
    <div className="plan-terms">
      <section>
        <h3>
          <Feather size={16} />
          {outline.kind === "note" ? "送给自己的正文" : "目标与范围"}
          <button className="desk-tool" onClick={() => edit(!editing)}>
            {editing ? "完成修改" : "修改"}
          </button>
        </h3>
        {editing ? (
          <>
            <label>
              目标或正文
              <textarea
                className="desk-input"
                rows={2}
                maxLength={240}
                value={outline.goal}
                onChange={(e) =>
                  change({
                    ...plan,
                    outline: {
                      ...outline,
                      goal: e.target.value.replaceAll("\n", " "),
                      question:
                        outline.kind === "note" &&
                        e.target.value.trim() &&
                        e.target.value.trim() !== outline.goal.trim()
                          ? ""
                          : outline.question,
                    },
                  })
                }
              />
            </label>
            {outline.kind !== "note" && (
              <label>
                关注重点
                <input
                  className="desk-input"
                  maxLength={240}
                  value={outline.focus}
                  onChange={(e) =>
                    change({ ...plan, outline: { ...outline, focus: e.target.value } })
                  }
                />
              </label>
            )}
          </>
        ) : (
          <>
            <p className="plan-goal">{outline.goal}</p>
            {outline.focus && outline.focus !== outline.goal && <p>重点 · {outline.focus}</p>}
          </>
        )}
      </section>
      <section>
        <h3>
          <Clock3 size={16} />
          时间与节奏
        </h3>
        <p>
          {plan.timing === "pending"
            ? "还没确定时间"
            : local
              ? timing(plan)
              : "拟定 · " + timing(plan)}{" "}
          · 上海时间
        </p>
        {outline.selection && (
          <div className="job-period omm-hours" role="group" aria-label="采集节奏">
            <button
              aria-pressed={plan.timing === "soon"}
              onClick={() => change({ ...plan, timing: "soon", intervalHours: 1, deadline: null })}
            >
              两分钟试收
            </button>
            <button
              aria-pressed={plan.timing === "overnight"}
              onClick={() =>
                change({
                  ...plan,
                  timing: "overnight",
                  deadline: Date.parse(tomorrow() + "T09:00:00+08:00"),
                })
              }
            >
              明早九点
            </button>
          </div>
        )}
        {outline.selection && plan.timing === "soon" && (
          <p>确认后读两次，间隔一分钟。两分钟后送至「成果」。</p>
        )}
        {night && <p>22:00 至次日 08:00 检查，已过的时点会标为错过。</p>}
        {night && (
          <div className="job-period omm-hours" role="group" aria-label="检查节奏">
            {([1, 2] as const).map((n) => (
              <button
                key={n}
                aria-pressed={plan.intervalHours === n}
                onClick={() => change({ ...plan, intervalHours: n })}
              >
                {n === 1 ? "每小时" : "每两小时"}
              </button>
            ))}
          </div>
        )}
        {night && (expired || plan.timing !== "overnight") && (
          <button
            className="desk-tool"
            onClick={() =>
              change({
                ...plan,
                timing: "overnight",
                deadline: Date.parse(tomorrow() + "T09:00:00+08:00"),
                outline: {
                  ...outline,
                  question: /^(?:本机|运行)检查只支持/.test(outline.question)
                    ? ""
                    : outline.question,
                },
              })
            }
          >
            改为明早九点
          </button>
        )}
        {local && !night && (
          <div className="job-period omm-hours" role="group" aria-label="交付时间">
            <button
              aria-pressed={plan.timing === "soon"}
              onClick={() => change({ ...plan, timing: "soon", deadline: null })}
            >
              两分钟后
            </button>
            <button
              aria-pressed={plan.timing === "once"}
              onClick={() =>
                change({
                  ...plan,
                  timing: "once",
                  deadline: deadline ?? Math.ceil((Date.now() + 900000) / 60000) * 60000,
                })
              }
            >
              指定时间
            </button>
          </div>
        )}
        {plan.timing === "once" && !night && local && (
          <input
            className="desk-input"
            aria-label="指定交付时间"
            type="datetime-local"
            value={deadline ? chinaDate(deadline) : ""}
            onChange={(e) =>
              change({
                ...plan,
                timing: e.target.value ? "once" : "pending",
                deadline: e.target.value ? Date.parse(e.target.value + ":00+08:00") : null,
              })
            }
          />
        )}
        {expired && <p role="alert">交付时间已过，请重新选择。</p>}
      </section>
      <section>
        <h3>
          <LockKeyhole size={16} />
          交付与边界
        </h3>
        <p>{limits(plan, writer)}</p>
      </section>
    </div>
  );
}

export function Review({
  writer,
  isolated = true,
  plan,
  checked,
  mark,
}: {
  plan: Candidate;
  writer?: string | undefined;
  isolated?: boolean;
  checked: boolean[];
  mark: (values: boolean[]) => void;
}) {
  const facts = [
    ["目标与范围", plan.outline.goal + (plan.outline.focus ? " · " + plan.outline.focus : "")],
    [
      "时间与节奏",
      timing(plan) +
        (plan.outline.selection && plan.timing === "soon" ? " · 间隔一分钟读两次" : "") +
        " · 上海时间" +
        (plan.timing === "overnight" ? "，22:00 至次日 08:00" : ""),
    ],
    [
      "交付与边界",
      limits(plan, writer) +
        (plan.outline.selection
          ? " 交付的成果仅本人可读。"
          : " 仅本人可读，执行时不联网采集、不调用模型。") +
        (isolated ? "请让 Mac 保持运行。" : ""),
    ],
  ];
  return (
    <div className="plan-review">
      {facts.map(([label, detail], i) => (
        <label key={label}>
          <input
            type="checkbox"
            checked={checked[i] ?? false}
            onChange={(e) => mark(checked.map((v, j) => (j === i ? e.target.checked : v)))}
          />
          <span>
            <strong>{label}</strong>
            {detail}
          </span>
        </label>
      ))}
    </div>
  );
}
