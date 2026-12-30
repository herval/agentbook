#!/usr/bin/env node
// Agentbook for Chrome on the Chrome Web Store, through Google's API (docs/chrome-web-store.md, section 4). From the
// repo's root:
//
//   node scripts/chrome-publish.ts            make extension-status: the version people have, and the one in review.
//                                             Changes nothing, and asks Google for a token that can't.
//   node scripts/chrome-publish.ts --publish  make extension-publish: builds extension/ as committed, uploads the
//                                             package and submits it for review. It goes live once Google approves.
//   node scripts/chrome-publish.ts --upload   make extension-upload: the same, without submitting. The console asks why
//                                             a new permission is needed only once a package that has it is uploaded.
//
// CHROME_WEB_STORE_KEY: the JSON key of the publisher's service account, as `agentbook-cli vault run` puts it in.
// TEXTS=1: the console already has section 3's texts, which the API can't change.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

const PUBLISHER = "ff8ee568-e96e-4cfc-9650-b87ed021e32a";
const ITEM = "edphmbdmcmkelnnphajfdjggdbhpbpme";
const API = process.env.CHROME_WEB_STORE_API || "https://chromewebstore.googleapis.com"; // another one for the test
const NAME = `v2/publishers/${PUBLISHER}/items/${ITEM}`;
const MANIFEST = "extension/manifest.json";
const GUIDE = "docs/chrome-web-store.md";
const POLL_MS = Number(process.env.CHROME_WEB_STORE_POLL_MS) || 5000;
const publishing = process.argv.includes("--publish");
const uploading = publishing || process.argv.includes("--upload");

type Revision = { state?: string; distributionChannels?: { crxVersion?: string }[] };
type Status = { publishedItemRevisionStatus?: Revision; submittedItemRevisionStatus?: Revision; lastAsyncUploadState?: string; takenDown?: boolean; warned?: boolean };

const fail = (why: string): never => {
  console.error(why);
  process.exit(1);
};
const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const versionOf = (r?: Revision) => r?.distributionChannels?.[0]?.crxVersion || "";
const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

function serviceAccount() {
  const text = process.env.CHROME_WEB_STORE_KEY || fail("CHROME_WEB_STORE_KEY isn't set: agentbook-cli vault run CHROME_WEB_STORE_KEY -- make extension-status");
  try {
    const key = JSON.parse(text);
    if (key.client_email && key.private_key && key.token_uri) return key as { client_email: string; private_key: string; private_key_id: string; token_uri: string };
  } catch {}
  return fail("CHROME_WEB_STORE_KEY isn't the whole text of a service account's JSON key.");
}

// A token for an hour, for what this run does and no more.
async function signIn(scope: string) {
  const key = serviceAccount();
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const claim = `${part({ alg: "RS256", typ: "JWT", kid: key.private_key_id })}.${part({ iss: key.client_email, scope, aud: key.token_uri, iat: now, exp: now + 3600 })}`;
  const assertion = `${claim}.${crypto.sign("RSA-SHA256", Buffer.from(claim), key.private_key).toString("base64url")}`;
  const r = await fetch(key.token_uri, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  const answer = await r.json().catch(() => ({})) as { access_token?: string; error?: string; error_description?: string };
  return answer.access_token || fail(`Google didn't take CHROME_WEB_STORE_KEY: ${answer.error_description || answer.error || r.status}.`);
}

const token = await signIn(`https://www.googleapis.com/auth/chromewebstore${uploading ? "" : ".readonly"}`);
async function ask<T>(what: string, url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${API}/${url}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } });
  const text = await r.text();
  if (!r.ok) {
    let why = text.slice(0, 500);
    try {
      const { error } = JSON.parse(text);
      why = [error.message, error.details && JSON.stringify(error.details)].filter(Boolean).join("\n");
    } catch {}
    fail(`Couldn't ${what} (${r.status}): ${why}`);
  }
  return JSON.parse(text);
}
const status = () => ask<Status>("read the listing's status", `${NAME}:fetchStatus`);

const now = await status();
const live = versionOf(now.publishedItemRevisionStatus);
const sent = versionOf(now.submittedItemRevisionStatus);
const sentState = now.submittedItemRevisionStatus?.state || "";
const version = JSON.parse(fs.readFileSync(MANIFEST, "utf8")).version as string;
const SAYS: Record<string, string> = { PENDING_REVIEW: "in review", STAGED: "approved, waiting to be published in the console", REJECTED: "rejected (the reason is in the publisher's email)", CANCELLED: "submission cancelled" };
console.log(`On the Chrome Web Store: ${live || "nothing yet"}`);
if (sent && (sent !== live || sentState !== "PUBLISHED")) console.log(`Submitted: ${sent}, ${SAYS[sentState] || sentState}`);
console.log(`In ${MANIFEST}: ${version}`);
if (now.warned) console.log("Google has a policy warning on the listing: see the console.");
if (now.takenDown) console.log("Google took the listing down for a policy violation: see the console.");
if (!uploading) process.exit(0);

// What would go wrong, before anything is built or sent.
if (now.takenDown) fail("Nothing was uploaded.");
if (git("status", "--porcelain")) fail("The package is built only from what's committed: commit or set aside the changes first.");
if (sentState === "PENDING_REVIEW" || sentState === "STAGED") fail(`${sent} is ${SAYS[sentState]}. Nothing was uploaded: wait for that one, or cancel it in the console.`);
const last = [live, sent].filter(Boolean).reduce((a, b) => (newer(b, a) ? b : a), "0");
if (!newer(version, last)) fail(`The store has had ${last}: set a higher "version" in ${MANIFEST} and commit it.`);

// The API takes the package alone. The description, the reasons for each permission and the reviewers' instructions are
// typed into the console, so they stop this when they've changed since the last version sent.
const texts = (at: string) => /^## 3\.[\s\S]*?(?=^## |(?![\s\S]))/m.exec(git("show", `${at}:${GUIDE}`))?.[0].trim() || "";
if (publishing && process.env.TEXTS !== "1") {
  const from = git("log", "--reverse", "--format=%H", `-S"version": "${last}"`, "--", MANIFEST).split("\n")[0];
  if (!from) fail(`Can't find the commit that set ${last} in ${MANIFEST}, to see whether the console's texts changed since. If the console has section 3 of ${GUIDE} as it is, run this again with TEXTS=1.`);
  if (texts(from) !== texts("HEAD")) fail(`Section 3 of ${GUIDE} changed since ${last}, and the API can't change the console's texts. Nothing was uploaded.\nSee what changed: git diff ${from.slice(0, 7)} HEAD -- ${GUIDE}\nPaste it in the console and save the draft, then run this again with TEXTS=1. For a permission the console doesn't list yet, run make extension-upload first.`);
}

execFileSync("make", ["--no-print-directory", "extension-zip"], { stdio: "inherit" });
const zip = fs.readFileSync("dist/agentbook-chrome.zip");
console.log(`Uploading ${version} (${Math.round(zip.length / 1024)} KB)…`);
const up = await ask<{ uploadState?: string; crxVersion?: string }>("upload the package", `upload/${NAME}:upload`, { method: "POST", headers: { "content-type": "application/zip" }, body: zip });
let state = up.uploadState;
for (let tries = 0; state === "IN_PROGRESS" && tries < 60; tries++) {
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  state = (await status()).lastAsyncUploadState;
}
if (state !== "SUCCEEDED") fail(`The upload ended as ${state || "nothing Google names"}. Nothing was submitted.`);
if (up.crxVersion && up.crxVersion !== version) fail(`Google read ${up.crxVersion} from the package, not ${version}. Nothing was submitted.`);
if (!publishing) {
  console.log(`${version} is uploaded as a draft. Nothing was submitted.`);
  process.exit(0);
}

const done = await ask<{ state?: string; warningInfo?: { warnings?: { reason?: string; description?: string }[] } }>("submit the package, which is uploaded", `${NAME}:publish`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
for (const w of done.warningInfo?.warnings || []) console.log(`Google warns: ${w.description || w.reason}`);
console.log(`${version} is ${SAYS[done.state || ""] || done.state || "submitted"}. People get it once Google approves.`);
