import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { configuration, type Configuration } from "./platform.js";

const invalid = () => new Error("Invalid private host configuration");
type ReadSecret = (name: string) => Promise<string>;

export async function readSecret(name: string, maxBytes = 65536) {
  const file = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes || (info.mode & 0o137) !== 0)
      throw invalid();
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

async function secret(path: string | undefined, name: string, read: ReadSecret) {
  if (path !== "/run/secrets/" + name) throw invalid();
  return (await read(path)).replace(/\n$/, "");
}

// Only the explicit private deployment uses this login. The schema owner stays
// in the migration container. Never mutate process.env or echo parsed secrets.
export async function runtimeDatabase(env: NodeJS.ProcessEnv, read = readSecret) {
  if (env["OMM_HOST"] !== "private") {
    if (env["OMM_DB_PASSWORD_FILE"]) throw invalid();
    return env;
  }
  if (
    env["NODE_ENV"] !== "production" ||
    env["DATABASE_URL"] !== undefined ||
    env["OMM_IDENTITY"] !== "on"
  )
    throw invalid();
  const password = await secret(env["OMM_DB_PASSWORD_FILE"], "omm_db_password", read);
  if (!/^[a-f0-9]{64}$/.test(password)) throw invalid();
  return { ...env, DATABASE_URL: "postgresql://omm_api:" + password + "@postgres:5432/mira_cloud" };
}

export async function privateSettings(env: NodeJS.ProcessEnv, read = readSecret) {
  if (
    env["NODE_ENV"] !== "production" ||
    env["OMM_HOST"] !== "private" ||
    env["OMM_IDENTITY"] !== "on" ||
    env["MIRA_CLOUD_KEY"] !== undefined ||
    env["OMM_SEAL_KEY"] !== undefined ||
    env["OMM_PLAN_URL"] !== undefined ||
    env["OMM_PLAN_MODEL"] !== undefined
  )
    throw invalid();
  const [key, seal, list] = await Promise.all([
    secret(env["MIRA_CLOUD_KEY_FILE"], "mira_cloud_key", read),
    secret(env["OMM_SEAL_KEY_FILE"], "omm_seal_key", read),
    secret(env["OMM_ADMISSION_FILE"], "omm_admission", read),
  ]);
  const rehearsal = env["OMM_REHEARSAL"] ?? "off";
  if (rehearsal !== "on" && rehearsal !== "off") throw invalid();
  const owners = list.split("\n");
  // This release authorizes model settings only on a single-owner host.
  if (env["OMM_MODEL_ENDPOINTS"] !== undefined && (owners.length !== 1 || rehearsal !== "off"))
    throw invalid();
  if (
    owners.length > 1000 ||
    owners.some((v) => !/^[0-9a-f]{64}$/.test(v)) ||
    new Set(owners).size !== owners.length
  )
    throw invalid();
  const config: Configuration = {
    ...configuration({ ...env, MIRA_CLOUD_KEY: key, OMM_SEAL_KEY: seal }),
    admission: new Set(rehearsal === "on" ? [] : owners),
  };
  const raw = env["OMM_MONTHLY_TOKENS"];
  if (raw === undefined) return { config };
  if (!/^(0|[1-9]\d{0,14})$/.test(raw)) throw invalid();
  return { config, monthlyTokens: Number(raw) };
}
