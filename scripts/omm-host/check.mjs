import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

const home = "/opt/mira-cloud";
function requireSafe(ok) {
  if (!ok) throw new Error("Private host preflight failed");
}

// Check the merged model, not the individual YAML layers. A plain list append
// would also mount the migration password into the API.
export function layout(config) {
  const { api, postgres, migrate } = config.services;
  const env = api.environment;
  requireSafe(api.read_only && api.user === "1000:1000" && api.group_add.join() === "45046");
  requireSafe(api.entrypoint.join(" ") === "node dist/server.js" && !api.command?.length);
  requireSafe(
    env.NODE_ENV === "production" && env.OMM_HOST === "private" && env.OMM_IDENTITY === "on",
  );
  requireSafe(!("DATABASE_URL" in env) && !("OMM_PLAN_URL" in env) && !("OMM_PLAN_MODEL" in env));
  requireSafe(
    !postgres.ports?.length &&
      !migrate.ports?.length &&
      api.ports.length === 1 &&
      api.ports[0].host_ip === "127.0.0.1" &&
      String(api.ports[0].published) === "34170",
  );
  requireSafe(config.secrets.db_password.file === join(home, "secrets", "db_password"));
  for (const service of [postgres, migrate]) {
    requireSafe(service.secrets.length === 1 && service.secrets[0].source === "db_password");
  }
  const files = {
    omm_db_password: "OMM_DB_PASSWORD_FILE",
    mira_cloud_key: "MIRA_CLOUD_KEY_FILE",
    omm_seal_key: "OMM_SEAL_KEY_FILE",
    omm_admission: "OMM_ADMISSION_FILE",
  };
  if (env.OMM_SERVER_MODEL) files.omm_model_key = "OMM_SERVER_MODEL_KEY_FILE";
  const names = Object.keys(files);
  requireSafe(api.secrets.length === names.length);
  for (const name of names) {
    const mount = api.secrets.find((s) => s.source === name);
    requireSafe(
      mount && (!mount.target || mount.target === name || mount.target === "/run/secrets/" + name),
    );
    requireSafe(
      config.secrets[name].file === join(home, "secrets", name) &&
        env[files[name]] === "/run/secrets/" + name,
    );
  }
  const space = api.volumes.find((v) => v.target === "/var/lib/omm/spaces");
  const offsite = env.OMM_PULL_SHA256 !== undefined;
  if (offsite) {
    const output = api.volumes.find((v) => v.target === "/run/omm-outgoing");
    requireSafe(
      /^[0-9a-f]{64}$/.test(env.OMM_PULL_SHA256) &&
        output?.source === join(home, "private/outgoing") &&
        output.type === "bind" &&
        output.read_only &&
        !output.bind?.create_host_path,
    );
  }
  requireSafe(
    api.volumes.length === (offsite ? 2 : 1) &&
      space.type === "bind" &&
      space.source === join(home, "private/spaces") &&
      space.target === "/var/lib/omm/spaces" &&
      env.OMM_SPACE_ROOT === space.target &&
      !space.read_only &&
      !space.bind?.create_host_path,
  );
  return { names, volume: env.OMM_VOLUME };
}

function checkPath(path, uid, gid, mode, directory = false) {
  const s = lstatSync(path);
  requireSafe(
    (directory ? s.isDirectory() : s.isFile() && s.nlink === 1) &&
      s.uid === uid &&
      s.gid === gid &&
      (s.mode & 0o7777) === mode &&
      realpathSync(path) === path,
  );
  return s;
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function checkAttachments(path, ids, uid, gid, depth = 0) {
  checkPath(path, uid, gid, 0o700, true);
  for (const name of readdirSync(path)) {
    requireSafe(depth <= 12 && !/[\\\p{Cc}]/u.test(name));
    const file = join(path, name);
    if (depth === 0) requireSafe(ids.has(name));
    if (lstatSync(file).isDirectory()) checkAttachments(file, ids, uid, gid, depth + 1);
    else {
      requireSafe(depth > 0);
      checkPath(file, uid, gid, 0o600);
    }
  }
}

export function checkVolume(path, volume, uid = 1000, gid = 1000) {
  checkPath(path, uid, gid, 0o700, true);
  const marker = join(path, ".omm-volume");
  requireSafe(checkPath(marker, uid, gid, 0o600).size <= 37);
  requireSafe(uuid.test(volume) && readFileSync(marker, "utf8").trim() === volume);
  const names = new Set(readdirSync(path));
  const ids = new Set();
  for (const file of names) {
    if (file === ".omm-volume" || file === "attachments") continue;
    const match = /^space-([a-f0-9-]+)\.sqlite(-journal|-wal|-shm)?$/.exec(file);
    requireSafe(match && uuid.test(match[1]) && names.has("space-" + match[1] + ".sqlite"));
    const info = checkPath(join(path, file), uid, gid, 0o600);
    if (!match[2]) {
      requireSafe(info.size > 0);
      ids.add(match[1]);
    }
  }
  if (names.has("attachments")) checkAttachments(join(path, "attachments"), ids, uid, gid);
}

if (import.meta.main) {
  try {
    const { names, volume } = layout(JSON.parse(readFileSync(0, "utf8")));
    checkPath(join(home, "secrets"), 0, 0, 0o700, true);
    requireSafe(checkPath(join(home, "secrets/db_password"), 0, 45045, 0o640).size > 0);
    for (const name of names)
      requireSafe(checkPath(join(home, "secrets", name), 0, 45046, 0o440).size > 0);
    checkPath(join(home, "private"), 0, 0, 0o700, true);
    checkVolume(join(home, "private/spaces"), volume);
    console.log("OMM_PRIVATE_MOUNT_CHECK=PASS");
  } catch {
    // Never echo Compose environment, file contents or private paths.
    console.error("Invalid private Compose, secret mounts or space volume");
    process.exitCode = 1;
  }
}
