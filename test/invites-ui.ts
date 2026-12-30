#!/usr/bin/env node
// What someone asks you, names you in or put you in, on Needs you, in a real browser (web/components/bar/invites.tsx):
// an ask to be your contact, an invitation into a group of theirs elsewhere, a thread of theirs that names you. They're
// rows on the Needs you card beside the feed, counted in the tab's title, and cards in the Inbox: Accept and Decline
// for an ask, said where it was asked; Open for a mention, which reads it; Dismiss (or Mark read) takes one off Needs
// you. And an invite of yours by email on your Contacts tab: Invited, then Accepted once they said yes on the relay's
// page, on the tab already open. The server's own say in what's there is test/people.ts's and test/contacts.ts's: here the page's data is the
// browser's (Fetch), as test/update-banner-ui.ts fakes it, and what it sends back is caught.
// Run: node test/invites-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-invites-")));
const PORT = testPort(7950, 30);
const URL = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T>, ms = 20e3): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(120);
  }
  return null;
};

async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "orchard", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-invites-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

// What the browser is answered instead of the server, by method and path; and what it sent them.
const fakes = new Map<string, () => { json: unknown }>();
const sent: { at: string; body: Json }[] = [];

async function connectChrome() {
  const endpoint = await until(async () => {
    try {
      const [p, ep] = fs.readFileSync(path.join(chromeProfile, "DevToolsActivePort"), "utf8").split("\n");
      return p && ep ? `ws://127.0.0.1:${p}${ep}` : null;
    } catch {
      return null;
    }
  });
  if (!endpoint) throw new Error("Headless Chrome didn't start");
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    ws!.addEventListener("open", resolve);
    ws!.addEventListener("error", reject);
  });
  let seq = 0;
  const waiting = new Map<number, (r: Json) => void>();
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
      return;
    }
    if (m.method !== "Fetch.requestPaused") return;
    const { requestId, request } = m.params;
    const at = `${request.method} ${new globalThis.URL(request.url).pathname}`;
    if (request.method === "POST") {
      let body: Json = {};
      try {
        body = JSON.parse(request.postData || "{}");
      } catch {}
      sent.push({ at, body });
    }
    const out = fakes.get(at)?.();
    if (!out) return void send("Fetch.continueRequest", { requestId }, m.sessionId);
    void send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify(out.json)).toString("base64") }, m.sessionId);
  });
  return {
    async openTab(cookie: string, width = 1280, height = 900) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/q/side*" }, { urlPattern: "*/api/people/*" }, { urlPattern: "*/api/bell/*" }, { urlPattern: "*/api/contacts" }] });
      const eq = cookie.indexOf("=");
      if (eq > 0) await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
      const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
      let loads = 0;
      const go = (hash: string) => cdp("Page.navigate", { url: `${URL}/?load=${++loads}${hash}` });
      const shot = async (name: string) => {
        if (!SHOT_DIR) return;
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
      };
      return { js, go, shot };
    },
  };
}

const CARD = "document.querySelector('section[aria-label=\"Needs you\"]')";
const ROWS = `[...(${CARD}?.querySelectorAll('[data-invite]') || [])].map((r) => ({ kind: r.dataset.invite, text: r.innerText.replace(/\\s+/g, ' ').trim(), href: r.getAttribute('href') }))`;
const DECK = "document.querySelector('.inbox-card--top')";
const DECK_KIND = `${DECK}?.querySelector('[data-invite]')?.dataset.invite || ''`;
const DECK_TEXT = `(${DECK}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button, a.btn') || [])].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } });
  const cookie = auth.cookie as string;
  const side = await req("GET", "/api/q/side", { cookie });
  check(side.status === 200 && side.records && side.order, "the page's own data answers");

  // alice asks to be oscar's contact; bob invites him to his group on another agentbook; carol names him in a thread.
  const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
  const ask = { kind: "contact-ask", id: "alice", title: "Alice Lee", emoji: null, by: "alice", at: ago(3), text: "We met at the meetup", needs: true };
  const invite = { kind: "space", id: "u_bob/group:ledger-import", title: "Ledger import", emoji: null, by: "bob", at: ago(9), space: "group:ledger-import", text: '@bob invited you to their group "Ledger import"', link: "#/people/bob", needs: true };
  const mention = { kind: "mention", id: "carol/t-42", title: "Fix the March totals", emoji: null, by: "carol", at: ago(20), text: '@carol named you in "Fix the March totals"', link: "#/people/carol/things/t-42", needs: true };
  const comment = { kind: "comment", id: "c-1", title: "Rotate the keys", emoji: null, by: "dave", at: ago(30), text: '@dave wrote on "Rotate the keys": did you try the staging vault?', quote: "did you try the staging vault?", link: "#/threads/t-7", needs: true };
  // A message held for her on an archived thread is on it (on one that isn't, its thread is); one she's dealt with
  // stays on the bell, off Needs you; and news isn't on it.
  const answered = { ...comment, id: "c-0", at: ago(40), needs: false };
  const news = { kind: "news", news: "turn", id: "p1", title: "Some thread", emoji: null, by: null, at: ago(1), text: "finished" };
  let added: Json[] = [ask, invite, mention, comment, answered, news];
  const counted = () => added.filter((x) => x.needs).length;
  fakes.set("GET /api/q/side", () => ({ json: { ...side, data: { ...side.data, added, unread_counts: { total: counted(), needs: counted(), updates: 0 } } } }));
  fakes.set("POST /api/people/alice/contact", () => ({ json: { contact: { contact: true } } }));
  fakes.set("POST /api/people/bob/spaces/group/ledger-import", () => ({ json: { state: "in" } }));
  fakes.set("POST /api/bell/dismiss", () => ({ json: {} }));

  const browser = await connectChrome();
  const tab = await browser.openTab(cookie);
  await tab.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await tab.go("#/");

  // ---------- the Needs you card beside the feed ----------
  const rows = (await until(async () => {
    const r = await tab.js(ROWS);
    return r?.length ? r : null;
  })) as Json[] | null;
  check(rows?.length === 4, `the Needs you card lists the ask, the invitation, the mention and the comment, not the answered comment or the news (${JSON.stringify(rows)})`);
  const row = (kind: string) => rows?.find((r) => r.kind === kind);
  check(/Alice Lee/.test(row("contact-ask")?.text) && /@alice invited you to be their contact/.test(row("contact-ask")?.text) && row("contact-ask")?.href === "#/people/alice", `the ask: who, and that it waits for an answer on her profile (${JSON.stringify(row("contact-ask"))})`);
  check(/Ledger import/.test(row("space")?.text) && /@bob invited you to their group/.test(row("space")?.text) && row("space")?.href === "#/people/bob", `the invitation: which group, whose, answered on his profile (${JSON.stringify(row("space"))})`);
  check(/Fix the March totals/.test(row("mention")?.text) && /@carol named you in a thread/.test(row("mention")?.text) && row("mention")?.href === "#/people/carol/things/t-42", `the mention: which thread, who, opening it (${JSON.stringify(row("mention"))})`);
  check(/Rotate the keys/.test(row("comment")?.text) && /@dave wrote on your thread/.test(row("comment")?.text) && row("comment")?.href === "#/threads/t-7", `the comment: which thread of yours, who, opening it (${JSON.stringify(row("comment"))})`);
  check(/Needs you\s*4/.test(String(await tab.js(`${CARD}.querySelector('h3').innerText`))), `its count says 4 (${await tab.js(`${CARD}.querySelector('h3').innerText`)})`);
  check(await until(async () => (await tab.js("document.title")) === "(4) agentbook"), `so does the tab's title (${await tab.js("document.title")})`);
  await tab.shot("invites-card");

  // ---------- the Inbox: a card each, answered there ----------
  await tab.js(`${button(CARD, "Open Inbox")}.click()`);
  check(await until(async () => (await tab.js(DECK_KIND)) === "contact-ask"), `Open Inbox: the ask is the top card (${await tab.js(DECK_KIND)})`);
  const askText = String(await tab.js(DECK_TEXT));
  check(/Alice Lee/.test(askText) && /@alice invited you to be their contact/.test(askText) && /We met at the meetup/.test(askText) && /Contacts see only what you share with them\./.test(askText), `it says who, what she wrote, and what Accept does (${askText.slice(0, 240)})`);
  await tab.shot("invites-inbox-ask");
  await tab.js(`${button(DECK, "Accept")}.click()`);
  check(await until(async () => sent.some((x) => x.at === "POST /api/people/alice/contact" && x.body.act === "yes")), `Accept says yes to her ask (${JSON.stringify(sent)})`);
  check(await until(async () => sent.some((x) => x.at === "POST /api/bell/dismiss" && x.body.key === "new:contact-ask::alice:alice" && x.body.at === ask.at)), "and takes it off Needs you");
  added = added.filter((x) => x !== ask);
  await tab.go("#/");
  check(await until(async () => (await tab.js(DECK_KIND)) === "space"), `next, the invitation (${await tab.js(DECK_KIND)})`);
  const invText = String(await tab.js(DECK_TEXT));
  check(/Ledger import/.test(invText) && /@bob invited you to their group/.test(invText) && /You see nothing in "Ledger import" until you accept/.test(invText), `it says which group, whose, and what Accept does (${invText.slice(0, 240)})`);
  await tab.js(`${button(DECK, "Decline")}.click()`);
  check(await until(async () => sent.some((x) => x.at === "POST /api/people/bob/spaces/group/ledger-import" && x.body.yes === false)), "Decline says no to it, on his agentbook's ask");
  added = added.filter((x) => x !== invite);
  await tab.go("#/");
  check(await until(async () => (await tab.js(DECK_KIND)) === "mention"), `then the mention (${await tab.js(DECK_KIND)})`);
  check(await tab.js(`!${button(DECK, "Accept")} && ${button(DECK, "Open")}?.getAttribute('href') === '#/people/carol/things/t-42'`), "with Open, to the thread, and nothing to accept");
  await tab.shot("invites-inbox-mention");
  // Mark read (→) takes it off Needs you.
  const before = sent.length;
  await tab.js("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))");
  check(await until(async () => sent.slice(before).some((x) => x.at === "POST /api/bell/dismiss" && x.body.key === "new:mention::carol/t-42:carol" && x.body.at === mention.at)), "Mark read dismisses it");
  added = added.filter((x) => x !== mention);
  await tab.go("#/");
  check(await until(async () => (await tab.js(DECK_KIND)) === "comment"), `then the comment (${await tab.js(DECK_KIND)})`);
  const comText = String(await tab.js(DECK_TEXT));
  check(/Rotate the keys/.test(comText) && /@dave wrote on your thread/.test(comText) && /did you try the staging vault\?/.test(comText) && /The agent hasn't seen the message/.test(comText), `it says what he wrote, and where to answer it (${comText.slice(0, 260)})`);
  check(await tab.js(`${button(DECK, "Open")}?.getAttribute('href') === '#/threads/t-7'`), "Open goes to your thread, where their card is");
  await tab.shot("invites-inbox-comment");

  // ---------- yours by email, on your Contacts tab ----------
  const email = { code: "e".repeat(24), email: "ada@work.example", at: ago(12), expires: new Date(Date.now() + 86400e3).toISOString(), sent: true };
  let emails: Json[] = [email, { ...email, code: "f".repeat(24), email: "ben@work.example", at: ago(60) }];
  let asked = 0;
  // The page's own data here: the one made up above never goes on with the live stream, which reads the tab again and again.
  const madeUp = fakes.get("GET /api/q/side")!;
  fakes.delete("GET /api/q/side");
  fakes.set("GET /api/contacts", () => (asked++, { json: { contacts: [], asks: [], emails } }));
  const MAILS = "[...document.querySelectorAll('.fl-list .fl-row')].map((r) => r.innerText.replace(/\\s+/g, ' ').trim())";
  await tab.go("#/people/oscar/contacts");
  check(await until(async () => /^ada@work\.example 12m ago Invited Cancel$/.test((await tab.js(MAILS))?.[0])), `an invite waiting says Invited, and when (${JSON.stringify(await tab.js(MAILS))})`);
  emails = [{ ...email, accepted: ago(1) }, emails[1]];
  check(await until(async () => /^ada@work\.example 1m ago Waiting for their agentbook Accepted Cancel$/.test((await tab.js(MAILS))?.[0]), 25e3), `accepted on the relay's page: the open tab says so, and what's left (${JSON.stringify(await tab.js(MAILS))})`);
  check(/^ben@work\.example .*Invited Cancel$/.test((await tab.js(MAILS))?.[1]), "and the other one still waits");
  await tab.shot("invites-contacts");
  emails = [emails[0]];
  await tab.go("#/people/oscar/contacts");
  await until(async () => (await tab.js(MAILS))?.length === 1);
  await sleep(4000); // what the page asks for as it opens
  const settled = asked;
  await sleep(16e3);
  check(asked === settled, `with none left waiting, it isn't asked for again (${settled}, ${asked})`);
  fakes.set("GET /api/q/side", madeUp);

  // ---------- on a phone ----------
  added = [ask, invite, mention];
  const phone = await browser.openTab(cookie, 390, 844);
  await phone.js("localStorage.setItem('agentbook.feedView', 'inbox')");
  await phone.go("#/");
  check(await until(async () => (await phone.js(DECK_KIND)) === "contact-ask"), "on a phone the Inbox has it too");
  check(await phone.js(`[...${DECK}.querySelectorAll('.inbox-card-dock .btn')].every((b) => b.getBoundingClientRect().right <= 390)`), "and its buttons fit the screen");
  await phone.shot("invites-phone");
  await phone.go("#/people/oscar/contacts");
  check(await until(async () => /Accepted Cancel$/.test((await phone.js(MAILS))?.[0])) && (await phone.js("[...document.querySelectorAll('.fl-list .fl-row *')].every((b) => b.getBoundingClientRect().right <= 390)")), "and the accepted invite fits a phone");
  await phone.shot("invites-contacts-phone");
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  try {
    server.kill("SIGTERM");
  } catch {}
  await sleep(300);
  fs.rmSync(chromeProfile, { recursive: true, force: true });
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
