// make extension-status, extension-upload and extension-publish (scripts/chrome-publish.ts), with a stand-in for Google's API and a
// repo of its own whose `make extension-zip` writes a stand-in package.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-chrome-publish-"));
const script = fileURLToPath(new URL("../scripts/chrome-publish.ts", import.meta.url));
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });

// Google: checks the key's signature, gives a token that carries its scope, and keeps what it was sent.
const revision = (state: string, crxVersion: string) => ({ state, distributionChannels: [{ deployPercentage: 100, crxVersion }] });
let store: Record<string, unknown> = {};
let upload: Record<string, unknown> = {};
let publish: { code: number; body: unknown } = { code: 200, body: {} };
let calls: string[] = [];
let sentPackage = "";
const google = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString();
  const say = (code: number, o: unknown) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(o));
  if (req.url === "/token") {
    const [head, claims, signature] = (new URLSearchParams(body).get("assertion") || "").split(".");
    if (!crypto.verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, "base64url"))) return say(400, { error: "invalid_grant", error_description: "Invalid JWT Signature." });
    return say(200, { access_token: JSON.parse(Buffer.from(claims, "base64url").toString()).scope });
  }
  const call = /items\/[a-z]{32}:(\w+)$/.exec(req.url || "")?.[1] || req.url || "";
  calls.push(call);
  const scope = req.headers.authorization?.replace("Bearer https://www.googleapis.com/auth/", "");
  if (call !== "fetchStatus" && scope !== "chromewebstore") return say(403, { error: { message: "Insufficient scope" } });
  if (call === "fetchStatus") return say(200, store);
  if (call === "upload") {
    assert.match(req.url || "", /^\/upload\/v2\/publishers\//);
    sentPackage = body;
    if (upload.uploadState === "IN_PROGRESS") store = { ...store, lastAsyncUploadState: "SUCCEEDED" };
    return say(200, upload);
  }
  if (call === "publish") return say(publish.code, publish.body);
  say(404, { error: { message: `No ${call}` } });
});
await new Promise<void>((resolve) => google.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
const key = { type: "service_account", client_email: "store@example.iam.gserviceaccount.com", private_key_id: "1", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: `${base}/token` };

// Not spawnSync: the stand-in for Google answers from this process.
async function run(args: string[] = ["--publish"], more: NodeJS.ProcessEnv = {}) {
  calls = [];
  sentPackage = "";
  const env = { ...process.env, CHROME_WEB_STORE_API: base, CHROME_WEB_STORE_POLL_MS: "10", CHROME_WEB_STORE_KEY: JSON.stringify(key), TEXTS: "", ...more };
  const child = spawn(process.execPath, [script, ...args], { cwd: repo, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  assert(!out.includes("PRIVATE KEY"), "the key is never printed");
  return { code, out };
}
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const write = (name: string, value: string) => {
  fs.mkdirSync(path.join(repo, path.dirname(name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), value);
};
const commit = (subject: string) => {
  git("add", "-A");
  git("commit", "-qm", subject);
};
const version = (v: string) => write("extension/manifest.json", `{\n  "manifest_version": 3,\n  "version": "${v}"\n}\n`);
const guide = (text: string, after = "") => write("docs/chrome-web-store.md", `# Guide\n\n## 2. Demo\n\nx\n\n## 3. Fields\n\n${text}\n\n## 4. Publish\n\n${after}\n`);

try {
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Publish Test");
  git("config", "user.email", "test@users.noreply.github.com");
  git("config", "commit.gpgsign", "false");
  write(".gitignore", "dist/\n");
  write("Makefile", "extension-zip:\n\t@mkdir -p dist && printf 'package ' > dist/agentbook-chrome.zip && grep -o '[0-9.]*[0-9]\"$$' extension/manifest.json >> dist/agentbook-chrome.zip\n");
  version("0.8.0");
  guide("Old words");
  commit("0.8.0");

  store = { publishedItemRevisionStatus: revision("PUBLISHED", "0.7.0"), submittedItemRevisionStatus: revision("PENDING_REVIEW", "0.8.0") };
  let r = await run([]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /On the Chrome Web Store: 0\.7\.0\nSubmitted: 0\.8\.0, in review\nIn extension\/manifest\.json: 0\.8\.0\n/);
  assert.deepEqual(calls, ["fetchStatus"]);
  console.log("PASS  The status names the version people have and the one in review, with a token that only reads");

  version("0.9.0");
  commit("0.9.0");
  r = await run();
  assert.equal(r.code, 1);
  assert.match(r.out, /0\.8\.0 is in review\. Nothing was uploaded/);
  assert.deepEqual(calls, ["fetchStatus"]);
  console.log("PASS  A version in review isn't replaced");

  store = { publishedItemRevisionStatus: revision("PUBLISHED", "0.8.0") };
  write("extension/panel.tsx", "x\n");
  r = await run();
  assert.match(r.out, /built only from what's committed/);
  commit("Panel");
  version("0.8.0");
  commit("Back to 0.8.0");
  r = await run();
  assert.equal(r.code, 1);
  assert.match(r.out, /The store has had 0\.8\.0: set a higher "version"/);
  store = { publishedItemRevisionStatus: revision("PUBLISHED", "0.10.0") };
  version("0.9.0");
  commit("0.9.0 again");
  r = await run();
  assert.match(r.out, /The store has had 0\.10\.0/);
  assert.deepEqual(calls, ["fetchStatus"]);
  console.log("PASS  Uncommitted changes and a version the store has had are refused before anything is sent");

  store = { publishedItemRevisionStatus: revision("PUBLISHED", "0.8.0") };
  guide("New words");
  commit("New words");
  r = await run();
  assert.equal(r.code, 1);
  assert.match(r.out, /Section 3 of docs\/chrome-web-store\.md changed since 0\.8\.0/);
  assert.deepEqual(calls, ["fetchStatus"]);
  upload = { uploadState: "SUCCEEDED", crxVersion: "0.9.0" };
  r = await run(["--upload"]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(calls, ["fetchStatus", "upload"]);
  assert.match(r.out, /0\.9\.0 is uploaded as a draft\. Nothing was submitted\./);
  console.log("PASS  A draft goes up before the console has the new texts, and isn't submitted");
  publish = { code: 200, body: { state: "PENDING_REVIEW", warningInfo: { warnings: [{ reason: "BROAD_HOSTS", description: "Review can take longer." }] } } };
  r = await run(["--publish"], { TEXTS: "1" });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(calls, ["fetchStatus", "upload", "publish"]);
  assert.match(sentPackage, /^package 0\.9\.0/);
  assert.match(r.out, /Google warns: Review can take longer\.\n0\.9\.0 is in review\./);
  console.log("PASS  Changed console texts stop the upload until TEXTS=1, and Google's warnings are shown");

  guide("Old words", "Words outside section 3");
  commit("Old words again");
  upload = { uploadState: "IN_PROGRESS" };
  r = await run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(calls, ["fetchStatus", "upload", "fetchStatus", "publish"]);
  console.log("PASS  A slow upload is waited for, and texts outside section 3 don't stop one");

  store = { publishedItemRevisionStatus: revision("PUBLISHED", "0.8.0") };
  for (const wrong of [{ uploadState: "FAILED" }, { uploadState: "SUCCEEDED", crxVersion: "0.8.9" }]) {
    upload = wrong;
    r = await run();
    assert.equal(r.code, 1);
    assert.match(r.out, /Nothing was submitted\./);
    assert.deepEqual(calls, ["fetchStatus", "upload"]);
  }
  upload = { uploadState: "SUCCEEDED", crxVersion: "0.9.0" };
  publish = { code: 400, body: { error: { message: "The item can't be published." } } };
  r = await run();
  assert.equal(r.code, 1);
  assert.match(r.out, /Couldn't submit the package, which is uploaded \(400\): The item can't be published\./);
  console.log("PASS  A failed upload or another version isn't submitted, and Google's own reason is shown");

  r = await run([], { CHROME_WEB_STORE_KEY: "" });
  assert.match(r.out, /CHROME_WEB_STORE_KEY isn't set/);
  r = await run([], { CHROME_WEB_STORE_KEY: "-----BEGIN" });
  assert.match(r.out, /isn't the whole text of a service account's JSON key/);
  const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  r = await run([], { CHROME_WEB_STORE_KEY: JSON.stringify({ ...key, private_key: other }) });
  assert.match(r.out, /Google didn't take CHROME_WEB_STORE_KEY: Invalid JWT Signature/);
  assert.equal(r.code, 1);
  console.log("PASS  A missing, cut off or refused key says so, without printing it");
} finally {
  google.close();
  fs.rmSync(repo, { recursive: true, force: true });
}
