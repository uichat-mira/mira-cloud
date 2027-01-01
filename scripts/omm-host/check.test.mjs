import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  chmodSync,
  linkSync,
  writeFileSync,
  rmSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkVolume, layout } from "./check.mjs";

test("a private mount must match the owner, volume and private modes and may not alias files", (t) => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "omm-volume-")));
  t.after(() => rmSync(path, { force: true, recursive: true }));
  const uid = process.getuid(),
    gid = process.getgid(),
    volume = randomUUID();
  const check = () => checkVolume(path, volume, uid, gid);
  assert.throws(check);
  writeFileSync(join(path, ".omm-volume"), volume, { mode: 0o600 });
  check();
  assert.throws(() => checkVolume(path, randomUUID(), uid, gid));
  assert.throws(() => checkVolume(path, volume, uid + 1, gid));
  chmodSync(path, 0o755);
  assert.throws(check);
  chmodSync(path, 0o700);
  const sqlite = join(path, "space-" + randomUUID() + ".sqlite");
  writeFileSync(sqlite, "sample", { mode: 0o600 });
  check();
  symlinkSync(sqlite, sqlite + "-wal");
  assert.throws(check);
  rmSync(sqlite + "-wal");
  linkSync(sqlite, sqlite + "-wal");
  assert.throws(check);
});

test("restored attachments and empty WAL require a matching private space", (t) => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "omm-restored-")));
  t.after(() => rmSync(path, { force: true, recursive: true }));
  const id = randomUUID();
  const volume = randomUUID();
  const check = () => checkVolume(path, volume, process.getuid(), process.getgid());
  const sqlite = join(path, "space-" + id + ".sqlite");
  const folder = join(path, "attachments", id, "v1");
  const file = join(folder, "report");
  writeFileSync(join(path, ".omm-volume"), volume, { mode: 0o600 });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(file, "", { mode: 0o600 });
  assert.throws(check);
  writeFileSync(sqlite + "-wal", "", { mode: 0o600 });
  assert.throws(check);
  writeFileSync(sqlite, "sample", { mode: 0o600 });
  check();
  chmodSync(file, 0o644);
  assert.throws(check);
  chmodSync(file, 0o600);
  symlinkSync(sqlite, join(folder, "linked"));
  assert.throws(check);
  rmSync(join(folder, "linked"));
  writeFileSync(join(folder, "bad\\path"), "sample", { mode: 0o600 });
  assert.throws(check);
  rmSync(join(folder, "bad\\path"));
  const deep = join(folder, ...Array(10).fill("sub"));
  mkdirSync(deep, { recursive: true, mode: 0o700 });
  writeFileSync(join(deep, "ok"), "", { mode: 0o600 });
  check();
  mkdirSync(join(deep, "extra"), { mode: 0o700 });
  writeFileSync(join(deep, "extra", "too-deep"), "", { mode: 0o600 });
  assert.throws(check);
});

test("the merged Compose model excludes migration privileges from the private API", () => {
  const owner = { secrets: [{ source: "db_password" }] };
  const environment = {
    NODE_ENV: "production",
    OMM_HOST: "private",
    OMM_IDENTITY: "on",
    OMM_SPACE_ROOT: "/var/lib/omm/spaces",
    OMM_DB_PASSWORD_FILE: "/run/secrets/omm_db_password",
    MIRA_CLOUD_KEY_FILE: "/run/secrets/mira_cloud_key",
    OMM_SEAL_KEY_FILE: "/run/secrets/omm_seal_key",
    OMM_ADMISSION_FILE: "/run/secrets/omm_admission",
  };
  const names = ["omm_db_password", "mira_cloud_key", "omm_seal_key", "omm_admission"];
  const api = {
    environment,
    read_only: true,
    user: "1000:1000",
    group_add: ["45046"],
    entrypoint: ["node", "dist/server.js"],
    ports: [{ host_ip: "127.0.0.1", published: "34170" }],
    secrets: names.map((source) => ({ source })),
    volumes: [
      {
        type: "bind",
        source: "/opt/mira-cloud/private/spaces",
        target: environment.OMM_SPACE_ROOT,
        bind: { create_host_path: false },
      },
    ],
  };
  const config = {
    services: { postgres: owner, migrate: owner, api },
    secrets: Object.fromEntries(
      [...names, "db_password"].map((name) => [name, { file: "/opt/mira-cloud/secrets/" + name }]),
    ),
  };
  assert.deepEqual(layout(config).names, names);
  api.secrets.push({ source: "db_password" });
  assert.throws(() => layout(config));
  api.secrets.pop();
  config.secrets.omm_db_password.file = config.secrets.db_password.file;
  assert.throws(() => layout(config));
  config.secrets.omm_db_password.file = "/opt/mira-cloud/secrets/omm_db_password";
  environment.OMM_SERVER_MODEL = "self-hosted";
  assert.throws(() => layout(config));
  environment.OMM_SERVER_MODEL_KEY_FILE = "/run/secrets/omm_model_key";
  api.secrets.push({ source: "omm_model_key" });
  config.secrets.omm_model_key = { file: "/opt/mira-cloud/secrets/omm_model_key" };
  assert.deepEqual(layout(config).names, [...names, "omm_model_key"]);
  api.volumes[0].bind.create_host_path = true;
  assert.throws(() => layout(config));
});
