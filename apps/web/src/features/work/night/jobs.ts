import { z } from "zod";
import { DRAFT_STORAGE_KEY, stageReady, type DelegationDraft } from "../delegation-document";
import { delegationScenarios, delegationSummary } from "../delegation-fixtures";

const key = "omm-private-work-v1";
const reference = z.object({
  title: z.string(),
  version: z.string(),
  excerpt: z.string(),
});
const acceptedStage = z.object({
  label: z.string(),
  revision: z.number(),
  body: z.string(),
  notes: z.array(z.string()),
});
const jobSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  intent: z.string().min(1),
  terms: z.array(z.string()),
  source: reference.optional(),
  recurring: z.boolean(),
  state: z.enum(["received", "running", "paused", "waiting", "ended", "done"]),
  reviews: z.array(z.array(acceptedStage)).optional(),
  events: z.array(z.string()),
  outputs: z.array(z.object({ version: z.string(), body: z.string() })),
  bookmarked: z.boolean(),
});

export type Job = z.infer<typeof jobSchema>;
export type Source = z.infer<typeof reference>;
export type Assignment = Pick<
  Job,
  "title" | "intent" | "terms" | "source" | "recurring" | "reviews"
>;
export type JobAction = "start" | "finish" | "pause" | "resume" | "end" | "bookmark";

export function readJobs(): Job[] {
  const value = sessionStorage.getItem(key);
  return value === null ? [] : jobSchema.array().parse(JSON.parse(value));
}

function store(jobs: Job[]) {
  sessionStorage.setItem(key, JSON.stringify(jobSchema.array().parse(jobs)));
}

function newJob(assignment: Assignment): Job {
  return {
    ...assignment,
    id: crypto.randomUUID(),
    state: "received",
    events: ["已接收，等待开始"],
    outputs: [],
    bookmarked: false,
  };
}

export function saveAssignment(assignment: Assignment) {
  const job = newJob(assignment);
  store([job, ...readJobs()]);
  return job.id;
}

// A saved receipt and its draft must agree even when the second write hits
// the storage quota. There is no asynchronous work between these writes.
function storeReviewed(jobs: Job[], draft: DelegationDraft, jobId: string) {
  const previous = sessionStorage.getItem(key);
  store(jobs);
  try {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ ...draft, jobId }));
  } catch (error) {
    if (previous === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, previous);
    throw error;
  }
  return jobId;
}

export function saveReviewedJob(draft: DelegationDraft) {
  const stages = [0, 1, 2] as const;
  if (
    draft.scenarioId === "overnight" ||
    draft.acceptedCount !== 3 ||
    draft.pendingComment ||
    draft.editingHistorical !== null ||
    draft.comments.some((c) => c.status === "open" || c.status === "suggested") ||
    stages.some((i) => {
      const stage = draft.stages[i];
      return (
        !stageReady(draft, i) ||
        !stage.accepted ||
        stage.accepted.revision !== stage.revision ||
        stage.markdown !== stage.accepted.markdown ||
        Object.entries(stage.config).some(([key, value]) => stage.accepted?.config[key] !== value)
      );
    })
  )
    throw new Error("请先确认全部约定");
  const scenario = delegationScenarios[draft.scenarioId];
  const review = stages.map((i) => ({
    label: scenario.stages[i],
    revision: draft.stages[i].revision,
    body: draft.stages[i].markdown,
    notes: draft.comments
      .filter((c) => c.stage === i)
      .map((c) => (c.status === "resolved" ? "已处理" : "已放弃") + " · " + c.text),
  }));
  const terms = stages.map((i) => delegationSummary(draft.scenarioId, i, draft.stages[i].config));
  if (draft.jobId) {
    const jobs = readJobs();
    const job = jobs.find((item) => item.id === draft.jobId);
    if (!job || job.intent !== draft.intent || !job.reviews) throw new Error("原委托不可用");
    job.reviews.push(review);
    job.terms = terms;
    job.events.push("重新确认第 " + job.reviews.length + " 版约定，不改变已开始的执行");
    return storeReviewed(jobs, draft, job.id);
  }
  const job = newJob({
    title: draft.scenarioId === "custom" ? draft.intent.slice(0, 36) : scenario.title,
    intent: draft.intent,
    terms,
    reviews: [review],
    recurring: draft.scenarioId === "radar" || draft.scenarioId === "custom",
  });
  return storeReviewed([job, ...readJobs()], draft, job.id);
}

export const jobStatus = {
  received: "已接收 · 等待开始",
  running: "本轮进行中",
  paused: "已暂停",
  waiting: "等候下次检查",
  ended: "已提前结束",
  done: "已交付",
};

export function transition(job: Job, action: JobAction): Job {
  const step = (state: Job["state"], event: string): Job => ({
    ...job,
    state,
    events: [...job.events, event],
  });
  if (action === "bookmark" && job.outputs.length) return { ...job, bookmarked: !job.bookmarked };
  if (job.state === "done" || job.state === "ended") return job;
  if (action === "end" && job.state !== "running")
    return step("ended", "已结束后续安排，保留原有记录");
  if (action === "resume" && job.state === "paused")
    return step("waiting", "已恢复，错过的检查不补做");
  if (action === "pause" && (job.state === "received" || job.state === "waiting"))
    return step("paused", "已暂停后续检查");
  const round = job.outputs.length + 1;
  if (action === "start" && (job.state === "received" || job.state === "waiting"))
    return step(
      "running",
      `第 ${round} 次演示已开始` + (job.reviews ? " · 约定第 " + job.reviews.length + " 版" : ""),
    );
  if (action === "finish" && job.state === "running") {
    const version = "v" + round;
    const body = job.source
      ? "本轮只复核了引用片段。尚未对照新资料，无法判断是否有变化。"
      : "本轮没有接入外部资料，暂时无法核实新的发现。已保留工作目标和约定，供下次继续。";
    return {
      ...step(job.recurring ? "waiting" : "done", `本轮演示结束，检查记录 ${version} 已放入成果`),
      outputs: [...job.outputs, { version, body }],
    };
  }
  return job;
}

export function updateJob(job: Job, action: JobAction) {
  const current = readJobs();
  const index = current.findIndex((item) => item.id === job.id);
  const existing = current[index];
  if (!existing || existing.events.length !== job.events.length) throw new Error("工作状态已变化");
  current[index] = transition(existing, action);
  store(current);
  return current;
}
