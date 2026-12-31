// Chrome signs in independently of a web session. Only the installed profile
// knows the random credential. Neither the authorizing page nor a phone gets
// that secret, and knowing a QR link cannot retrieve the connection.
import crypto from "node:crypto";
import { chromeNames, chromePairVersion, threadSettings } from "../../plugin/shared/chrome.ts";
import type { BrowserApproval, ChromeAccount, ChromeCall, ChromeName } from "../../plugin/shared/chrome.ts";
import { browserProtocol, usesChrome } from "../../plugin/shared/browser.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import { isPicture } from "../../plugin/shared/life.ts";
import { PAIR_MS, pairNumber } from "../../plugin/shared/phones.ts";
import { assertionRefusal } from "../../plugin/shared/signed.ts";
import { fileOf } from "../../plugin/shared/store.ts";
import type { PasskeySignature } from "../../plugin/shared/types.ts";
import { PUBLIC_ORIGIN } from "../config.ts";
import { live, phonePush } from "../core/services.ts";
import { accounts, blobs, relay } from "../core/state.ts";
import { agentRef, ownerOf } from "../core/refs.ts";
import { askRoute, fail, ok, readBody, route, safeName, send } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import type { SignedBody } from "../core/types.ts";
import type { BrowserRow } from "../storage/browsers.ts";
import { browsers } from "./browser-yes.ts";
import { browserWork, panelCall, privateThreadOf, revokeBrowser } from "./browser.ts";
import { chromeStart, knownRoot, namesShared } from "./browser-app.ts";
import { fileBytes, fileHeaders } from "./files.ts";
import { confirmed } from "./images.ts";
import { nextPageNeeds, pageNeedsOf } from "./page-needs.ts";
import { phoneOf, phones } from "./phones.ts";
import { prefsOf } from "./prefs.ts";
import { viewForReq } from "./views.ts";

interface Pending {
  id: string;
  hash: string;
  origin: string;
  extension: string;
  name: ChromeName;
  until: number;
  code?: string;
  phone?: string;
  number?: string;
  account?: ChromeAccount;
}
const pending = new Map<string, Pending>();
const expired = "Code expired. Request a new code in Chrome.";
const removed = "Browser disconnected. Connect again.";
const random = () => crypto.randomBytes(32).toString("base64url");
function sweep() {
  for (const [hash, p] of pending) if (p.until <= Date.now()) pending.delete(hash);
}
function drop(user: string, id: string) {
  if (!browsers.remove(user, id)) return false;
  revokeBrowser(id);
  live.check();
  return true;
}

export function disconnectBrowsers(user: string) {
  for (const [hash, p] of pending) if (p.account?.user === user || (p.phone && phones.get(user, p.phone))) pending.delete(hash);
  for (const row of browsers.of(user)) {
    browsers.remove(user, row.id);
    revokeBrowser(row.id);
  }
  live.check();
}

route("GET", "/api/browsers", (req, res) => ok(res, { browsers: browsers.of(req.user.id) }));
route("POST", "/api/browsers/:id/remove", (req, res, { params }) => {
  if (!drop(req.user.id, params.id)) return fail(res, 404, "Browser already disconnected.");
  ok(res);
});

// The isolated script in a signed-in Agentbook tab checks the account before
// showing the button, then binds approval to the requested profile and user.
const identity = (req: Req): ChromeAccount => ({ user: req.user.id, username: req.user.username });
route("GET", "/api/browsers/account", (req, res) => ok(res, { ...identity(req), version: chromePairVersion }));
route("POST", "/api/browsers/authorize", async (req, res) => {
  const b = await readBody<SignedBody & { id?: string; extension?: string }>(req);
  sweep();
  const p = [...pending.values()].find(p => p.id === b.id);
  if (!p || p.code || p.account || p.extension !== b.extension || p.origin !== req.headers.origin || req.headers["x-agentbook-user"] !== req.user.id) {
    return fail(res, 403, "Approval unavailable. Check the account and connect again.");
  }
  // Never one for the apps to sign: it signs a browser in as its person.
  if (!confirmed(req, res, b, "browser.connect", { id: p.id, extension: p.extension, origin: p.origin, name: p.name }, null, {})) return;
  p.account = identity(req);
  ok(res, p.account);
});

// Scanning only reserves the request. No web cookie or phone signing lease
// can substitute for a fresh signature by the phone that scanned the code.
for (const op of ["scan", "approve", "decline"]) {
  route("POST", "/api/browsers/" + op, async (req, res) => {
    const b = await readBody<{ code?: string; origin?: string; sig?: PasskeySignature }>(req);
    const phone = phoneOf(req);
    if (!phone || phone.user_id !== req.user.id) return fail(res, 403, "Scan with a paired phone.");
    const key = accounts.passkeys(req.user.id).find(k => k.id === phone.key);
    if (!key) return fail(res, 403, "Phone key removed.");
    sweep();
    const p = typeof b.code === "string" && [...pending.values()].find(x => x.code === b.code);
    if (!p || !p.code || p.account || p.origin !== b.origin || (p.origin !== PUBLIC_ORIGIN && new URL(p.origin).host !== req.headers.host)) return fail(res, 410, expired);
    if (p.phone && p.phone !== phone.id) return fail(res, 409, "Another phone scanned the code.");
    const approval: BrowserApproval = { v: 1, kind: "browser.pair", origin: p.origin, code: p.code, browser: p.id, name: p.name };
    if (op === "scan") {
      p.phone = phone.id;
      p.number = pairNumber(p.code, key.spki);
      return ok(res, { approval, number: p.number, until: new Date(p.until).toISOString() });
    }
    if (p.phone !== phone.id) return fail(res, 403, "Scan the code first.");
    if (op === "decline") {
      pending.delete(p.hash);
      return ok(res);
    }
    if (assertionRefusal(approval, b.sig, { keys: [key], origin: p.origin, rpId: new URL(p.origin).hostname })) {
      return fail(res, 403, "Phone approval failed. Try again.");
    }
    p.account = identity(req);
    ok(res);
  });
}

function begin(res: Res, hash: string, origin: string, extension: string, b: Extract<ChromeCall, { op: "begin" }>) {
  sweep();
  if (pending.size >= 512) return fail(res, 429, "Too many pairing requests. Try again in five minutes.");
  if (!chromeNames.includes(b.name) || !["tab", "phone"].includes(b.way) || pending.has(hash) || browsers.registered(hash)) return fail(res, 400, "Invalid pairing request.");
  const phone = b.way === "phone";
  if (phone && !origin.startsWith("https://") && !(process.env.AGENTBOOK_PHONE_LOCAL === "1" && new URL(origin).hostname === "localhost")) {
    return fail(res, 409, "Use the HTTPS address from the phone app.");
  }
  const p: Pending = { id: random(), hash, origin, extension, name: b.name, until: Date.now() + PAIR_MS };
  if (phone) p.code = random();
  pending.set(hash, p);
  const link = p.code && "agentbook://browser#v1." + Buffer.from(JSON.stringify({ u: origin, c: p.code })).toString("base64url");
  ok(res, { id: p.id, until: new Date(p.until).toISOString(), link });
}

function enroll(res: Res, b: ChromeCall, p: Pending) {
  if (b.op === "cancel") {
    pending.delete(p.hash);
    return ok(res);
  }
  if (b.op === "poll") return ok(res, p.account ? { state: "approved", ...p.account, number: p.number }
    : p.phone ? { state: "asking", number: p.number } : { state: "waiting" });
  if (b.op !== "finish" || !p.account || p.account.user !== b.user) return fail(res, 403, "Confirm the account in Chrome.");
  const u = accounts.byId(p.account.user);
  if (!u || u.deleted || u.disabled || u.username !== p.account.username) return fail(res, 403, "Account changed. Connect again.");
  if (p.phone && !phones.get(u.id, p.phone)) return fail(res, 403, "Phone removed. Connect again.");
  const taken = new Set(browsers.of(u.id).map(x => x.name));
  let name: string = p.name;
  for (let n = 2; taken.has(name); n++) name = p.name + " " + n;
  const at = new Date().toISOString();
  const row: BrowserRow = { id: crypto.randomUUID(), user_id: u.id, name, extension: p.extension, origin: p.origin, created: at, seen: at };
  browsers.add(row, p.hash);
  pending.delete(p.hash);
  ok(res, { id: row.id, name });
}

// Who asks: the credential, extension and address each call carries in its headers, or null once refused.
type PageOrigin = (origin: string, host?: string) => boolean;
function chromeCaller(req: Req, res: Res, pageOrigin: PageOrigin) {
  const origin = req.headers["x-agentbook-hub"];
  const extension = /^chrome-extension:\/\/([a-p]{32})$/.exec(req.headers.origin || "")?.[1];
  const token = /^Browser ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || "")?.[1];
  if (!extension || !token || req.headers.cookie || typeof origin !== "string" || origin.length > 300 ||
      !/^https?:\/\//.test(origin) || !URL.canParse(origin) || new URL(origin).origin !== origin || !pageOrigin(origin, req.headers.host) ||
      (!origin.startsWith("https:") && !["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname))) {
    return void fail(res, 403, "Check the Agentbook address and Chrome permissions.");
  }
  return { origin, extension, hash: sha256(token) };
}
const accountOf = (row: BrowserRow | undefined | null) => {
  const user = row && accounts.byId(row.user_id);
  return user && !user.disabled && !user.deleted ? user : null;
};

// A file attached in the panel, kept as the page keeps one until the message goes: its bytes are the body, so they
// can't share the JSON entry point below. Nothing else is taken here, and nothing is given back but its id.
export async function chromeFile(req: Req, res: Res, name: string | null, pageOrigin: PageOrigin) {
  const who = chromeCaller(req, res, pageOrigin);
  if (!who) return;
  const user = accountOf(browsers.get(who.hash, who.origin, who.extension));
  if (!user) return fail(res, 401, removed);
  const bytes = await readBody(req, true);
  if (!browsers.get(who.hash, who.origin, who.extension)) return fail(res, 401, removed);
  phonePush.here(user.id);
  ok(res, { id: blobs.upload(bytes, { name: safeName(name), owner: user.id }).id });
}

// What the person does in the panel, as a click on the page: they're at a browser, so their phone waits a little
// before it buzzes (../phone-push.ts). The rest is the panel reading, or the agent in its page.
const DONE = new Set<ChromeCall["op"]>(["start", "say", "answer", "set", "stop", "presets"]);

// One credential-only entry point. A paired browser has no web session, no
// general route proxy, and no way to manufacture a signed machine command.
export async function chromeRequest(req: Req, res: Res, pageOrigin: PageOrigin) {
  const who = chromeCaller(req, res, pageOrigin);
  if (!who) return;
  const { origin, extension, hash } = who;
  const b = await readBody<ChromeCall & SignedBody & { version: number; protocol: number }>(req);
  if (b?.version !== chromePairVersion || b.protocol !== browserProtocol) return fail(res, 409, "Update Agentbook for Chrome.");
  const row = browsers.get(hash, origin, extension);
  if (!row) {
    if (b.op === "begin") return begin(res, hash, origin, extension, b);
    if (b.op === "poll" || b.op === "finish" || b.op === "cancel") {
      sweep();
      const p = pending.get(hash);
      if (!p || p.origin !== origin || p.extension !== extension) return b.op === "poll" ? ok(res, { state: "over" }) : fail(res, 410, expired);
      return enroll(res, b, p);
    }
    return fail(res, 401, removed);
  }
  const user = accountOf(row);
  if (!user) return fail(res, 401, removed);
  req.user = user;
  // Said by Chrome on its own, all day long: no sign of a person there.
  if (b.op !== "work") browsers.seen(row);
  if (DONE.has(b.op)) phonePush.here(user.id);
  if (b.op === "disconnect") {
    drop(user.id, row.id);
    return ok(res);
  }
  if (b.op === "check") return ok(res, { ...identity(req), id: row.id, theme: prefsOf(user.id).theme });
  const call = async (method: "GET" | "POST", path: string, body?: object) => {
    const result = await askRoute(user, method, path, body);
    if (!browsers.get(hash, origin, extension)) return fail(res, 401, removed);
    send(res, result.status, result.body);
  };
  const bad = () => fail(res, 403, "Chrome needs a private thread with your own agent.");
  // The panel is for the agents that work in Chrome through it. What waits on a web page can be any agent's.
  const canRead = (id: string) => usesChrome(privateThreadOf(user.id, id)?.agent?.kind);
  if (b.op === "home") return call("GET", "/api/browser");
  if (b.op === "search" && typeof b.q === "string") return call("GET", "/api/browser?" + new URLSearchParams({ q: b.q.slice(0, 300) }));
  if (b.op === "launch" && typeof b.lid === "string" && b.lid) return call("GET", "/api/browser?launch=" + encodeURIComponent(b.lid));
  if (b.op === "start") {
    const a = typeof b.agent === "string" && agentRef(b.agent);
    if (!a || ownerOf(a.D)?.id !== user.id || !usesChrome(a.a.kind) || typeof b.prompt !== "string") return bad();
    const how = chromeStart(user, viewForReq(req), a.D.name, b.with);
    if (typeof how === "string") return fail(res, 409, how);
    const shared = namesShared(user, b.prompt);
    if (shared) return fail(res, 409, shared);
    return call("POST", "/api/launch", { ...how, agent: a.id, prompt: b.prompt, files: b.files, browser: true, people: [], signed: b.signed });
  }
  if (b.op === "branches") {
    if (typeof b.machine !== "string" || typeof b.root !== "string" || !knownRoot(viewForReq(req), b.machine, b.root)) return fail(res, 404, "Folder missing.");
    return call("GET", "/api/branches?" + new URLSearchParams({ machine: b.machine, root: b.root }));
  }
  if (b.op === "presets") {
    const { save, remove, rename, to, used } = (b.change || {}) as Record<string, unknown>;
    return call("POST", "/api/me/presets", { save, remove, rename, to, used });
  }
  if (b.op === "answer") {
    const r = typeof b.question === "string" && relay.resolve(b.question);
    const q = r && r.D.store.state.questions.find(x => x.id === r.local);
    if (!q?.post || q.routine || ((q.kind === "secret" || q.vault) && !b.skip) || !privateThreadOf(user.id, relay.idOf(r.D, q.post)) || (!b.skip && typeof b.value !== "string")) return bad();
    return call("POST", "/api/questions/" + encodeURIComponent(b.question) + "/answer", { ...(b.skip ? { skip: true } : { value: b.value }), signed: b.signed });
  }
  if (b.op === "needs") {
    const needs = await nextPageNeeds(req, typeof b.known === "string" ? b.known : undefined, (end) => void res.once("close", end));
    return browsers.get(hash, origin, extension) ? ok(res, needs) : fail(res, 401, removed);
  }
  if (b.op === "work") {
    const posts = await browserWork(user.id, row.id, b.idle, (end) => void res.once("close", end));
    return browsers.get(hash, origin, extension) ? ok(res, { posts: posts.filter(canRead) }) : fail(res, 401, removed);
  }
  if (b.op === "say" && b.need !== undefined) {
    if (typeof b.text !== "string" || !privateThreadOf(user.id, b.post)) return bad();
    if (!pageNeedsOf(req).needs.some((n) => n.key === b.need && n.thread.id === b.post)) return fail(res, 409, "Already answered.");
    const why = namesShared(user, b.text);
    if (why) return fail(res, 409, why);
    return call("POST", "/api/sessions/" + encodeURIComponent(b.post) + "/messages", { text: b.text, ...(typeof b.own === "string" ? { own: b.own } : {}), signed: b.signed });
  }
  if (!("post" in b) || !canRead(b.post)) return bad();
  const id = encodeURIComponent(b.post);
  if (b.op === "watch" || b.op === "thread") {
    // A snapshot and subsequent deltas use the same live watch as the web
    // app, minus other threads, file events, step logs and shell output.
    const post = b.post;
    const valid = () => {
      const u = accounts.byId(user.id);
      return !!u && !u.disabled && !u.deleted && !!browsers.get(hash, origin, extension) && !!canRead(post);
    };
    const watch = b.op === "watch" ? live.subscribe(req, {
      send: (_, event, json) => {
        if (["put", "del", "messages", "live"].includes(event)) res.write(`{"event":"${event}","data":${json}}\n`);
      },
      ping: () => { res.write("\n"); },
      end: () => res.end(),
    }, valid) : null;
    if (watch) res.once("close", watch.close);
    const q = new URLSearchParams({ n: "50" });
    if (watch) q.set("live", watch.id);
    if (b.op === "thread" && typeof b.before === "string" && b.before) q.set("before", b.before);
    const r = await askRoute(user, "GET", "/api/q/thread/" + id + "?" + q, null);
    if (!valid()) return bad();
    if (r.status !== 200) return send(res, r.status, r.body);
    const { records, thread, messages, older, earlier, live: activity } = r.body;
    const data = { records, thread, messages, older, earlier, live: activity };
    if (!watch) return ok(res, data);
    if (!r.body.watching) return fail(res, 409, "Reopen the thread.");
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" });
    res.write(JSON.stringify({ event: "snapshot", data }) + "\n");
    return;
  }
  if (b.op === "picture") {
    const r = typeof b.file === "string" && relay.resolve(b.file);
    const f = r && fileOf(r.D.store.state, r.local);
    if (!f?.post || relay.idOf(r.D, f.post) !== b.post || !isPicture(f)) return fail(res, 404, "Unknown file");
    const got = await fileBytes(r.D, f);
    if (!browsers.get(hash, origin, extension) || !canRead(b.post)) return bad();
    if ("error" in got) return fail(res, got.status, got.error);
    res.writeHead(200, { ...fileHeaders(f, true), "content-length": got.buf.length, "cache-control": "no-store" });
    return void res.end(got.buf);
  }
  const shared = b.op === "say" && typeof b.text === "string" && namesShared(user, b.text);
  if (shared) return fail(res, 409, shared);
  if (b.op === "say" && typeof b.text === "string") return call("POST", "/api/sessions/" + id + "/messages", { text: b.text, files: b.files, browser: true, signed: b.signed });
  if (b.op === "set" && threadSettings.includes(b.what) && typeof b.value === "string") return call("POST", "/api/sessions/" + id + "/" + b.what, { [b.what]: b.value, signed: b.signed });
  if (b.op === "stop") return call("POST", "/api/sessions/" + id + "/stop", { signed: b.signed });
  if (b.op === "channel") return panelCall(req, res, b.post, { protocol: b.protocol, client: b.client, op: b.action, id: b.id, value: b.value, back: b.back }, row.id);
  return bad();
}
