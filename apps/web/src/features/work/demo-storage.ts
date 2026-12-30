// These keys are exclusive to the offline prototype. Never import old drafts into Cloud.
const prefix = "omm:demo:v1:";
export const demoKeys = {
  draft: prefix + "draft",
  nightDraft: prefix + "nightDraft",
  nightRun: prefix + "nightRun",
  jobs: prefix + "jobs",
  decisions: prefix + "decisions",
  layout: prefix + "layout",
} as const;
