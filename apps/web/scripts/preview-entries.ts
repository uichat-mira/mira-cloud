import type { Plugin } from "vite";
import { previewArtifacts, previewTasks } from "../src/features/work/fixture-data.ts";

// Static hosts may serve directory indexes without supplying an SPA rewrite.
// Emit just the built shell for known entry points. All entries share the
// hashed /assets files, and no draft, query string or API response is baked in.
const paths = [
  "/attention",
  "/new",
  "/new/overnight",
  "/new/review-lab",
  "/diagnostics",
  "/notifications",
  "/notifications/deliveries",
  "/settings/general",
  "/settings/notifications",
  "/tasks",
  "/artifacts",
  ...previewTasks.map(({ id }) => "/tasks/" + id),
  ...previewArtifacts.map(({ id }) => "/artifacts/" + id),
];

export function previewEntries(): Plugin {
  return {
    name: "omm-preview-entries",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      const shell = bundle["index.html"];
      if (shell?.type !== "asset") this.error("Missing Web entry document");
      for (const path of paths) {
        this.emitFile({
          type: "asset",
          fileName: path.slice(1) + "/index.html",
          source: shell.source,
        });
      }
    },
  };
}
