import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:https";
import { homedir } from "node:os";
import { join } from "node:path";

export const root = join(homedir(), "Library", "Application Support", "OhMyMira-Recovery");
const limit = 512 * 1024 * 1024;
const digest = /^[a-f0-9]{64}$/;
function check(ok) {
  if (!ok) throw new Error("Offsite snapshot rejected");
}

export function directory(path) {
  const s = lstatSync(path);
  check(
    s.isDirectory() &&
      s.uid === process.getuid() &&
      (s.mode & 0o777) === 0o700 &&
      realpathSync(path) === path,
  );
}

function readPrivate(path, size) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = fstatSync(fd);
    check(
      s.isFile() &&
        s.uid === process.getuid() &&
        (s.mode & 0o777) === 0o600 &&
        s.nlink === 1 &&
        s.size <= size,
    );
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

export function key(path) {
  const value = readPrivate(join(path, "pull.key"), 44).replace(/\n$/, "");
  check(/^[a-zA-Z0-9_-]{43}$/.test(value));
  return value;
}

function sync(path) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function atomic(path, name, data) {
  const tmp = join(path, "." + randomUUID() + ".tmp");
  try {
    writeFileSync(tmp, data, { mode: 0o600, flag: "wx", flush: true });
    renameSync(tmp, join(path, name));
    sync(path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function snapshot(token, connect) {
  // Native HTTPS with an unpooled socket, no environment proxy or redirect handling.
  return new Promise((resolve, reject) => {
    const req = connect(
      "https://cloud.tomzlab.cn/api/v1/ops/snapshot",
      {
        method: "GET",
        agent: false,
        rejectUnauthorized: true,
        signal: AbortSignal.timeout(180000),
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/x-tar",
          "Accept-Encoding": "identity",
        },
      },
      resolve,
    );
    req.on("error", reject);
    req.end();
  });
}

function octal(header, offset, length) {
  const digits = header.toString("latin1", offset, offset + length).replace(/[\0 ]+$/, "");
  check(/^[0-7]+$/.test(digits));
  return Number.parseInt(digits, 8);
}

// Only inspect flat USTAR metadata. Authenticating the GCM payloads belongs
// to offline recovery, which holds the decryption key.
function archiveKind(fd, length) {
  const header = Buffer.alloc(512);
  const indices = new Set();
  let kind;
  let offset = 0;
  while (offset < length) {
    check(readSync(fd, header, 0, 512, offset) === 512);
    if (header.every((byte) => byte === 0)) {
      check(length - offset >= 1024 && length - offset <= 1024 * 1024);
      const end = Buffer.alloc(length - offset);
      check(
        readSync(fd, end, 0, end.length, offset) === end.length && end.every((byte) => byte === 0),
      );
      check(kind && indices.size && [...indices].every((i) => i < indices.size));
      return kind;
    }
    const sum = octal(header, 148, 8);
    header.fill(32, 148, 156);
    check(header.reduce((n, b) => n + b, 0) === sum);
    check(header.toString("latin1", 257, 265) === "ustar\x0000" && header[156] === 48);
    check(header.subarray(157, 257).every((b) => !b) && header.subarray(345, 500).every((b) => !b));
    const name = header.toString("latin1", 0, 100).replace(/\0+$/, "");
    const size = octal(header, 124, 12);
    check(size >= 28 && size <= 128 * 1024 * 1024 + 28);
    const index = /^(0|[1-9]\d{0,6})\.gcm$/.exec(name);
    if (index) {
      const i = Number(index[1]);
      check(!indices.has(i));
      indices.add(i);
    } else {
      check(!kind && (name === "manifest.gcm" || name === "drill-manifest.gcm"));
      kind = name === "manifest.gcm" ? "backup" : "drill";
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error("Missing archive trailer");
}

function publish(base, tmp, kind, sha256, bytes) {
  const path = join(base, kind);
  if (!existsSync(path)) {
    mkdirSync(path, { mode: 0o700 });
    sync(base);
  }
  directory(path);
  const index = join(path, "latest.json");
  const prior = existsSync(index) ? JSON.parse(readPrivate(index, 1024)) : null;
  if (prior)
    check(digest.test(prior.current) && (prior.previous === null || digest.test(prior.previous)));
  const target = join(path, sha256 + ".tar");
  const changed = prior?.current !== sha256;
  // A replay of the previous generation must not displace a newer one.
  check(sha256 !== prior?.previous);
  renameSync(tmp, target);
  sync(path);
  sync(base);
  if (changed)
    atomic(
      path,
      "latest.json",
      JSON.stringify({
        current: sha256,
        previous: prior?.current ?? null,
        receivedAt: new Date().toISOString(),
      }),
    );
  const previous = changed ? prior?.current : prior.previous;
  // Prune only after the new archive and index have both reached disk.
  for (const file of readdirSync(path)) {
    if (/^[a-f0-9]{64}\.tar$/.test(file) && file !== sha256 + ".tar" && file !== previous + ".tar")
      rmSync(join(path, file));
  }
  sync(path);
  return { kind, sha256, bytes, changed };
}

function checkOtherReceivers(base, own) {
  for (const file of readdirSync(base)) {
    const id = /^pull-([1-9]\d{0,8})\.part$/.exec(file);
    if (!id || file === own) continue;
    try {
      process.kill(Number(id[1]), 0);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
      rmSync(join(base, file), { force: true });
      continue;
    }
    throw new Error("Receiver busy");
  }
}

export async function receive(base = root, connect = request) {
  directory(base);
  const own = "pull-" + process.pid + ".part";
  const tmp = join(base, own);
  let stage = "lock";
  let response;
  const fd = openSync(tmp, "wx+", 0o600);
  try {
    checkOtherReceivers(base, own);
    stage = "key";
    const token = key(base);
    stage = "request";
    response = await snapshot(token, connect);
    stage = "headers";
    const headers = response.headers;
    const size = headers["content-length"];
    const sha256 = headers["x-omm-sha256"];
    check(
      response.statusCode === 200 &&
        headers["content-type"] === "application/x-tar" &&
        !headers["transfer-encoding"] &&
        (!headers["content-encoding"] || headers["content-encoding"] === "identity") &&
        typeof sha256 === "string" &&
        digest.test(sha256) &&
        typeof size === "string" &&
        /^[1-9]\d{0,8}$/.test(size),
    );
    const bytes = Number(size);
    check(bytes >= 1024 && bytes <= limit && bytes % 512 === 0);
    const hash = createHash("sha256");
    let count = 0;
    stage = "transfer";
    for await (const chunk of response) {
      count += chunk.length;
      check(count <= bytes);
      hash.update(chunk);
      writeFileSync(fd, chunk);
    }
    check(response.complete && count === bytes);
    stage = "integrity";
    check(hash.digest("hex") === sha256);
    stage = "archive";
    const kind = archiveKind(fd, bytes);
    stage = "commit";
    fsyncSync(fd);
    const receipt = publish(base, tmp, kind, sha256, bytes);
    atomic(
      base,
      "status.json",
      JSON.stringify({ ok: true, at: new Date().toISOString(), ...receipt }),
    );
    return receipt;
  } catch {
    atomic(base, "status.json", JSON.stringify({ ok: false, at: new Date().toISOString(), stage }));
    throw new Error("Snapshot failed at " + stage);
  } finally {
    response?.destroy();
    closeSync(fd);
    rmSync(tmp, { force: true });
  }
}

if (import.meta.main) {
  process.umask(0o077);
  try {
    await receive();
    console.log("OMM_OFFSITE_OK");
  } catch {
    console.error("OMM_OFFSITE_FAILED");
    process.exitCode = 1;
  }
}
