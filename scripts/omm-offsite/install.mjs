import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { atomic, directory, key, root } from "./receive.mjs";

export const label = "cn.tomzlab.ohmymira.offsite";
function xml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
export function plist(node, base) {
  if (!isAbsolute(node) || !isAbsolute(base) || /[\r\n\0]/.test(node + base))
    throw new Error("Invalid path");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(node)}</string>
    <string>${xml(join(base, "receive.mjs"))}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>900</integer>
  <key>Umask</key><integer>63</integer>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`;
}

function install(node) {
  if (process.platform !== "darwin" || process.getuid() === 0 || !isAbsolute(node))
    throw new Error("Expected user session and absolute Node path");
  const binary = realpathSync(node);
  const version = execFileSync(binary, ["--version"], { encoding: "utf8" });
  if (!/^v24\./.test(version)) throw new Error("Expected Node 24");
  directory(root);
  key(root);
  const folder = join(homedir(), "Library", "LaunchAgents");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const info = lstatSync(folder);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid() ||
    info.mode & 0o022 ||
    realpathSync(folder) !== folder
  )
    throw new Error("Unsafe LaunchAgents directory");
  const name = label + ".plist";
  const file = join(folder, name);
  const program = readFileSync(new URL("./receive.mjs", import.meta.url));
  atomic(root, "receive.mjs", program);
  atomic(folder, name, plist(binary, root));
  execFileSync("/usr/bin/plutil", ["-lint", file], { stdio: "ignore" });
  const domain = "gui/" + process.getuid();
  const target = domain + "/" + label;
  const launch = "/bin/launchctl";
  if (spawnSync(launch, ["print", target], { stdio: "ignore" }).status === 0)
    execFileSync(launch, ["bootout", target], { stdio: "ignore" });
  execFileSync(launch, ["bootstrap", domain, file], { stdio: "ignore" });
  execFileSync(launch, ["print", target], { stdio: "ignore" });
}

if (import.meta.main) {
  process.umask(0o077);
  try {
    if (process.argv.length !== 3) throw new Error("Expected one argument");
    install(process.argv[2]);
    console.log("OMM_OFFSITE_AGENT_INSTALLED");
  } catch {
    console.error("OMM_OFFSITE_AGENT_INSTALL_FAILED");
    process.exitCode = 1;
  }
}
