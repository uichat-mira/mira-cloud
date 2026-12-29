// Follow links between a source task and its results without changing shells.
export function deskDetailPath(path: string) {
  const [pathname, search] = path.split("?");
  const query = new URLSearchParams(search);
  query.set("desk", "1");
  return pathname + "?" + query.toString();
}
