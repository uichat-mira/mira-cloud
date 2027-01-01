import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, sep } from "node:path";

// Publish the opt-in document last. Never patch an active release or copy demo assets.
export function createEntry(input, output) {
  if (
    basename(input) !== "index.html" ||
    basename(output) !== "index.html" ||
    !lstatSync(input).isFile()
  )
    throw new Error("Expected source and destination index.html");
  const root = realpathSync(dirname(input));
  const dest = dirname(output);
  const candidate = join(realpathSync(dirname(dest)), basename(dest));
  if (candidate === root || candidate.startsWith(root + sep))
    throw new Error("Choose a separate output directory");
  const source = readFileSync(input, "utf8");
  const tag = '<div id="root"></div>';
  const script = source.match(/<script type="module"[^>]* src="\/(assets\/index-[\w-]+\.js)"/);
  if (
    !script ||
    !lstatSync(join(root, script[1])).isFile() ||
    !source.includes("mira-cloud-theme-v1") ||
    source.includes("omm:demo:v1:") ||
    source.replaceAll("&#39;", "'").includes("connect-src 'none'") ||
    existsSync(join(root, "new/overnight/index.html")) ||
    source.includes("data-workspace") ||
    source.split(tag).length !== 2
  )
    throw new Error("Expected an unmodified public Web build");
  if (!existsSync(candidate)) mkdirSync(candidate);
  if (!lstatSync(candidate).isDirectory() || readdirSync(candidate).length)
    throw new Error("Output directory must be empty");
  for (const dir of ["assets", "licenses"]) {
    cpSync(join(root, dir), join(candidate, dir), {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter(file) {
        const info = lstatSync(file);
        if (!info.isDirectory() && !info.isFile()) throw new Error("Unexpected Web asset");
        return true;
      },
    });
  }
  writeFileSync(
    join(candidate, "index.html"),
    source.replace(tag, '<div id="root" data-workspace="cloud"></div>'),
    { flag: "wx" },
  );
}

if (import.meta.main) {
  if (process.argv.length !== 4)
    throw new Error("Expected public index.html and a new private index.html");
  createEntry(process.argv[2], process.argv[3]);
  console.log("OMM_PRIVATE_WEB_ENTRY=PASS");
}
