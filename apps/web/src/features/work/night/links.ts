import { withPreviewParam } from "../workspace-routing";

// Follow links between a source task and its results without changing shells.
export function deskDetailPath(path: string) {
  return withPreviewParam(path, "desk", "1");
}
