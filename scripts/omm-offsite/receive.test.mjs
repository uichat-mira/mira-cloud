import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { receive } from "./receive.mjs";
import { label, plist } from "./install.mjs";

const digest = (data) => createHash("sha256").update(data).digest("hex");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

function archive(dir, names = ["0.gcm", "1.gcm", "manifest.gcm"]) {
  const source = mkdtempSync(join(dir, "fixture-"));
  for (const name of names) writeFileSync(join(source, name), randomBytes(128), { mode: 0o600 });
  return execFileSync("tar", ["--format=ustar", "-C", source, "-cf", "-", "--", ...names], {
    env: { PATH: process.env.PATH, COPYFILE_DISABLE: "1" },
  });
}

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "omm-offsite-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = join(dir, "private");
  mkdirSync(base, { mode: 0o700 });
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(join(base, "pull.key"), secret + "\n", { mode: 0o600 });
  let calls = 0;
  function pull(data, { statusCode = 200, headers = {}, complete = true } = {}) {
    return receive(base, (url, options, respond) => {
      calls++;
      assert.equal(url, "https://cloud.tomzlab.cn/api/v1/ops/snapshot");
      assert.equal(options.method, "GET");
      assert.equal(options.headers.Authorization, "Bearer " + secret);
      assert.equal(options.agent, false);
      assert.equal(options.rejectUnauthorized, true);
      return Object.assign(new EventEmitter(), {
        end() {
          respond(
            Object.assign(Readable.from([data.subarray(0, 57), data.subarray(57)]), {
              complete,
              statusCode,
              headers: {
                "content-type": "application/x-tar",
                "content-length": String(data.length),
                "x-omm-sha256": digest(data),
                ...headers,
              },
            }),
          );
        },
      });
    });
  }
  return {
    dir,
    base,
    secret,
    pull,
    calls: () => calls,
    status: () => read(join(base, "status.json")),
  };
}

test("authenticates only to the fixed origin and retains two distinct generations separately from drills", async (t) => {
  const { dir, base, pull, status } = fixture(t);
  const a = archive(dir),
    b = archive(dir),
    c = archive(dir);
  const drill = archive(dir, ["0.gcm", "1.gcm", "drill-manifest.gcm"]);
  const index = join(base, "backup", "latest.json");
  assert.equal((await pull(a)).changed, true);
  const initial = read(index);
  assert.equal((await pull(a)).changed, false);
  assert.deepEqual(read(index), initial);
  await pull(b);
  await pull(drill);
  assert.equal(read(join(base, "drill", "latest.json")).current, digest(drill));
  await pull(c);
  assert.equal(read(index).current, digest(c));
  assert.equal(read(index).previous, digest(b));
  assert.deepEqual(
    readdirSync(join(base, "backup")).sort(),
    [digest(b) + ".tar", digest(c) + ".tar", "latest.json"].sort(),
  );
  const file = join(base, "backup", digest(c) + ".tar");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readFileSync(file), c);
  assert.equal(status().ok, true);
  await assert.rejects(pull(b));
  assert.equal(read(index).current, digest(c));
});

test("fails closed before replacing a valid generation on redirects, transfer or archive errors", async (t) => {
  const { dir, base, pull, status, calls, secret } = fixture(t);
  const valid = archive(dir);
  await pull(valid);
  const bad = Buffer.from(valid);
  bad[0] ^= 1;
  const cases = [
    [valid, { statusCode: 302, headers: { location: "https://example.invalid" } }],
    [valid, { statusCode: 503 }],
    [valid, { headers: { "content-type": "text/plain" } }],
    [valid, { headers: { "content-length": String(512 * 1024 * 1024 + 512) } }],
    [valid, { headers: { "content-length": String(valid.length - 512) } }],
    [valid, { headers: { "content-length": String(valid.length + 512) } }],
    [valid, { headers: { "content-encoding": "gzip" } }],
    [valid, { complete: false }],
    [valid, { headers: { "x-omm-sha256": "0".repeat(64) } }],
    [bad],
    [Buffer.alloc(1024)],
    [archive(dir, ["plain.sqlite", "manifest.gcm"])],
    [archive(dir, ["0.gcm", "2.gcm", "manifest.gcm"])],
    [archive(dir, ["0.gcm", "1.gcm", "manifest.gcm", "drill-manifest.gcm"])],
  ];
  for (const [body, options] of cases) {
    await assert.rejects(pull(body, options));
    assert.equal(status().ok, false);
    assert.ok(!JSON.stringify(status()).includes(secret));
    assert.equal(read(join(base, "backup", "latest.json")).current, digest(valid));
    assert.ok(!readdirSync(base).some((s) => s.endsWith(".part")));
  }
  assert.equal(calls(), 1 + cases.length);
});

test("rejects shared paths, links and malformed credentials before any request", async (t) => {
  const { base, dir, pull, calls } = fixture(t);
  const key = join(base, "pull.key");
  const body = archive(dir);
  chmodSync(base, 0o755);
  await assert.rejects(pull(body));
  chmodSync(base, 0o700);
  chmodSync(key, 0o644);
  await assert.rejects(pull(body));
  chmodSync(key, 0o600);
  writeFileSync(key, "invalid");
  await assert.rejects(pull(body));
  rmSync(key);
  symlinkSync(join(dir, "secret"), key);
  await assert.rejects(pull(body));
  assert.equal(calls(), 0);
});

test("LaunchAgent definition uses absolute stable paths and a 15 minute interval without secret arguments", () => {
  const xml = plist(
    "/opt/A & B/bin/node",
    "/Users/sample/Library/Application Support/OhMyMira-Recovery",
  );
  assert.ok(xml.includes(label));
  assert.ok(xml.includes("A &amp; B"));
  assert.ok(xml.includes("OhMyMira-Recovery/receive.mjs"));
  assert.ok(xml.includes("<integer>900</integer>"));
  assert.ok(!xml.includes("pull.key"));
  assert.throws(() => plist("node", "/tmp"));
  if (process.platform === "darwin")
    execFileSync("/usr/bin/plutil", ["-lint", "-"], { input: xml });
});
