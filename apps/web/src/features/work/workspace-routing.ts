import { createPath, matchRoutes, parsePath } from "react-router";
import {
  findPreviewArtifact,
  findPreviewTask,
  type PreviewArtifact,
  type PreviewScenario,
  type PreviewTask,
} from "./fixture-data";

export type PreviewLink = (path: string) => string;
export type TaskTopic = "overview" | "progress" | "artifacts";
export type ArtifactTopic = "preview" | "source" | "versions";
export type DetailRoute =
  | { kind: "task"; task: PreviewTask | undefined; view: TaskTopic }
  | { kind: "artifact"; artifact: PreviewArtifact | undefined; view: ArtifactTopic };

export function withPreviewParam(path: string, key: "scenario" | "desk", value: string) {
  const location = parsePath(path);
  const query = new URLSearchParams(location.search);
  query.set(key, value);
  return createPath({ ...location, search: query.toString() });
}

function taskTopic(value: string | null): TaskTopic {
  if (value === "artifacts") return "artifacts";
  if (value === "progress" || value === "runs" || value === "history") return "progress";
  return "overview";
}

function artifactTopic(value: string | null): ArtifactTopic {
  if (value === "source" || value === "versions") return value;
  return "preview";
}

// Match once for the shell, its breadcrumb and the content. An inaccessible
// scenario may identify a route, but must never look up its example data.
const details = [{ path: "/tasks/:taskId" }, { path: "/artifacts/:artifactId" }];

export function detailRoute(
  pathname: string,
  view: string | null,
  scenario: PreviewScenario,
): DetailRoute | null {
  const params = matchRoutes(details, pathname)?.[0]?.params;
  if (!params) return null;
  const { taskId, artifactId } = params;
  if (taskId !== undefined)
    return {
      kind: "task",
      task: scenario === "active" ? findPreviewTask(taskId) : undefined,
      view: taskTopic(view),
    };
  return {
    kind: "artifact",
    artifact: scenario === "active" ? findPreviewArtifact(artifactId) : undefined,
    view: artifactTopic(view),
  };
}

export function getContextTitle(
  pathname: string,
  scenario: PreviewScenario,
  detail: DetailRoute | null,
): string {
  if (detail) {
    if (scenario !== "active") return scenario === "empty" ? "尚无工作" : "工作数据不可用";
    return detail.kind === "task"
      ? (detail.task?.title ?? "工作")
      : (detail.artifact?.title ?? "成果");
  }
  if (pathname === "/new/review-lab") return "批注与 Diff 实验";
  if (pathname === "/new/overnight") return "AI 行业晨报";
  if (pathname === "/new") return "交代工作";
  if (pathname === "/attention") return "待处理";
  if (pathname === "/artifacts") return "成果";
  if (pathname === "/tasks") return "全部工作";
  if (pathname === "/diagnostics") return "连接诊断";
  if (pathname === "/notifications") return "全部消息";
  if (pathname === "/notifications/deliveries") return "送达记录";
  if (pathname === "/settings/general") return "通用";
  if (pathname === "/settings/notifications") return "通知与送达";
  return "概览";
}
