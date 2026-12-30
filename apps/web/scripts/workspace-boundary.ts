import type { Plugin } from "vite";

// Only the demo build gets a different root. Inspect lazy chunks too, since a
// hidden route or a runtime flag is not an isolation boundary.
export function workspaceBoundary(demo: boolean): Plugin {
  return {
    name: "omm-workspace-boundary",
    transformIndexHtml: {
      order: "pre",
      handler(html, context) {
        if (!demo) return html;
        const page = html
          .replace("/src/main.tsx", "/src/demo.tsx")
          .replace("mira-cloud-theme-v1", "omm:demo:v1:theme")
          .replace("· 工作台", "· 演示");
        if (context.server) return page;
        return {
          html: page,
          tags: [
            {
              tag: "meta",
              attrs: { "http-equiv": "Content-Security-Policy", content: "connect-src 'none'" },
              injectTo: "head-prepend",
            },
          ],
        };
      },
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const raw of Object.keys(chunk.modules)) {
          const id = raw.replaceAll("\\", "/").split("?")[0]!;
          const forbidden = demo
            ? /\/src\/(main\.tsx|pages\/cloud\.tsx|features\/connection\/)/.test(id)
            : /\/src\/(demo\.tsx|pages\/workspace\.tsx|features\/(preview-debug|notifications|work)\/.*\.tsx?$)/.test(
                id,
              );
          if (forbidden || id.includes("/packages/omm-runtime/")) {
            this.error(`Unexpected workspace dependency in ${chunk.fileName}: ${id}`);
          }
        }
      }
    },
  };
}
