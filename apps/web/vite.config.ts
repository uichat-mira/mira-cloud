import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { workspaceBoundary } from "./scripts/workspace-boundary.ts";

export default defineConfig(async ({ mode }) => {
  const demo = mode === "demo";
  const server = demo
    ? {}
    : { proxy: { "/api": { target: "http://127.0.0.1:3000", changeOrigin: false } } };
  return {
    plugins: [
      react(),
      tailwindcss(),
      workspaceBoundary(demo),
      demo && (await import("./scripts/preview-entries.ts")).previewEntries(),
    ],
    build: { outDir: demo ? "dist-demo" : "dist" },
    // The offline preview has no proxy to the local Cloud service.
    server,
    preview: server,
  };
});
