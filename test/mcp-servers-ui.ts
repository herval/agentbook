#!/usr/bin/env node
// MCP servers on Connectors, in a real browser (the screens of mockups/mcp-servers): Add's one box, which searches what
// there is or takes an address; signing in on the company's page and coming back to the new server's panel; a server that
// wants an app made by hand, or a token; what agents may do there, tool by tool, workspace by workspace and machine by
// machine; the log; one whose sign-in ended; renaming and removing. Then the thread's side: a call that asks first, as the
// words it would send, wherever a question shows, and a step by the server's name and mark. Against stand-ins for the
// companies and for agentbook-relay (fake-mcp-remote.ts).
// Run: node test/mcp-servers-ui.ts   (AGENTBOOK_SHOT_DIR: a folder for its pictures, in light and dark, and on a phone)

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { startConnectRelay, startRemoteMcp } from "./fake-mcp-remote.ts";
import type { FakeTool } from "./fake-mcp-remote.ts";
import { startLinear } from "./fake-linear.ts";
import { check, SHOT_DIR, sleep, start, until } from "./harness-chrome.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

/* ---------- the companies ---------- */

const tools = (reads: string, changes: string): FakeTool[] => [...reads.split(" ").map((name) => ({ name, readOnly: true, description: `${name} reads.` })), ...changes.split(" ").map((name) => ({ name, description: `${name} changes.` }))];
const SEND = { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to"] };
const mailTools = tools("search_threads get_thread list_labels", "create_draft label_thread create_filter update_draft trash_thread");
mailTools[0].description = "Searches and lists email threads.\nNewest first.";
mailTools.splice(3, 0, { name: "send_message", description: "Sends a new email immediately.", schema: SEND, run: (a) => `sent to ${a.to}` });
const gmail = await startRemoteMcp({ signin: "hand", title: "Gmail", tools: mailTools });
const notion = await startRemoteMcp({ signin: "doc", title: "Notion", tools: tools("search fetch", "create-pages update-page") });
const sentry = await startRemoteMcp({ signin: "doc", title: "Sentry", tools: tools("search_issues find_projects", "update_issue") });
const draw = await startRemoteMcp({ signin: "none", title: "Excalidraw", tools: tools("read_me", "create_view") });
const acme = await startRemoteMcp({ signin: "token", title: "Acme internal", tools: tools("look", "change") });
const issues = await startRemoteMcp({ signin: "none", title: "Linear", tools: tools("ListIssues", "CreateIssue DeleteIssue") });
const linear = await startLinear({ key: "lin_api_test0123456789" });
const relay = await startConnectRelay();
gmail.oauth.signinAs = "demo@acme.com";
notion.oauth.signinAs = "Acme";
sentry.oauth.signinAs = "acme";

const t = await start("mcp-servers-ui", 5770, 20, () => ({
  AGENTBOOK_MACHINE: "orchard",
  AGENTBOOK_RELAY_URL: relay.url,
  AGENTBOOK_MCP_HOSTS: [gmail, notion, sentry, draw, acme, issues].map((r) => r.host).join(),
  AGENTBOOK_GMAIL_MCP_URL: gmail.mcp,
  AGENTBOOK_NOTION_MCP_URL: notion.mcp,
  AGENTBOOK_SENTRY_MCP_URL: sentry.mcp,
  AGENTBOOK_EXCALIDRAW_MCP_URL: draw.mcp,
  AGENTBOOK_LINEAR_URL: linear.url,
  AGENTBOOK_LINEAR_WEB_URL: linear.web,
  AGENTBOOK_LINEAR_MCP_URL: issues.mcp,
}));
const { cookie, req } = t;
const get = (p: string) => req("GET", p, { cookie });
const post = (p: string, body: unknown = {}) => req("POST", p, { cookie, body });
const all = async (): Promise<Json> => get("/api/connectors");
const kept = async (name: string): Promise<Json> => (await all()).connectors.find((c: Json) => c.name === name);
const server = async (name: string): Promise<Json> => (await get(`/api/connect/${(await kept(name))?.id}`)).server;

/* ---------- what's on the page ---------- */

const DLG = "document.querySelector('dialog[open]')";
const LIST = "document.querySelector('#set-connectors')";
const TITLE = `(${DLG}?.querySelector('.viewer-t')?.textContent || '')`;
const words = (el: string) => `(${el}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') || [])].find((b) => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)})`;
const press = (scope: string, label: string) => `(() => { const b = ${button(scope, label)}; b?.click(); return !!b; })()`;
const fill = (name: string, v: string, scope = DLG) => `(() => { const i = ${scope}?.querySelector('[name="${name}"]'); if (!i) return false; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
const row = (scope: string, name: string) => `[...(${scope}?.querySelectorAll('.set-rows li') || [])].find((r) => r.querySelector('.set-name')?.textContent.trim() === ${JSON.stringify(name)})`;
const fact = (name: string) => row(DLG, name);
const mine = (name: string) => row(LIST, name);
const openRow = (el: string) => `(() => { const b = ${el}?.querySelector('.set-name button'); b?.click(); return !!b; })()`;
const TOAST = "[...document.querySelectorAll('.toast')].map((e) => e.innerText.trim()).filter(Boolean).join(' | ')";
const ERR = words(`${DLG}?.querySelector('.auth-err')`);
// Nothing runs past the screen, in the modal or on the page, and the modal's buttons are on it.
const FITS = `document.documentElement.scrollWidth <= innerWidth && (() => { const d = ${DLG}; if (!d) return true; const r = d.getBoundingClientRect(), f = d.querySelector('.modal-f')?.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && (!f || f.bottom <= innerHeight + 1) && [...d.querySelectorAll('.modal-body, .modal-form')].every((b) => b.scrollWidth <= b.clientWidth); })()`;
// The app's own rule for what a person reads (AGENTS.md): never "it".
const IT = `[...document.querySelectorAll('#set-connectors, dialog[open], .ask, .toast')].flatMap((e) => (e.innerText + ' ' + [...e.querySelectorAll('[placeholder],[title],[aria-label]')].map((x) => [x.getAttribute('placeholder'), x.getAttribute('title'), x.getAttribute('aria-label')].join(' ')).join(' ')).split('\\n')).filter((l) => /\\b(it|its|itself|it's)\\b/i.test(l)).join(' / ')`;

type Tab = Awaited<ReturnType<typeof t.openTab>>;
const sees = (tab: Tab, expression: string, ms = 8000) => until(() => tab.js(expression), ms);
const wordy = new Set<string>();
let phone: Tab | null = null;
async function shot(tab: Tab, name: string) {
  const it = await tab.js(IT);
  if (it) wordy.add(`${name}: ${it}`);
  if (!(await tab.js(FITS))) check(false, `${name} fits the screen`);
  if (!SHOT_DIR) return;
  await tab.js("document.activeElement?.blur?.(), 1");
  for (const scheme of ["light", "dark"]) {
    await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    await sleep(160);
    await tab.shot(`${name}-${scheme}`);
  }
  await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
}
const SETTINGS = "#/people/oscar/settings/connectors";

try {
  for (const repo of ["shop", "platform", "ledger", "clinic-records"]) await post("/api/workspaces", { repo: `acme/${repo}` });
  const tab = await t.openTab(cookie, 1280, 1000);

  console.log("\n-- with none yet");
  await tab.go(SETTINGS);
  check(await sees(tab, `!!${LIST}?.querySelector('.mcp-kinds') && !!${LIST}.querySelector('input[name=q]')`), "with no connectors, the card itself is what there is to connect");
  check((await tab.js(`[...${LIST}.querySelectorAll('.conn-panel-h')].map((h) => h.textContent).join()`)) === "Tools,Tasks & code,Data,APIs,Cloud", "by what they're for, tools first");
  const plain = await tab.js(`[...${LIST}.querySelectorAll('.mcp-kinds .cn-brand')].filter((e) => !/cn-brand--(?!sm\\b)/.test(e.className)).map((e) => e.parentElement.innerText.trim()).join()`);
  check(plain === "" && (await tab.js(`${LIST}.querySelectorAll('.mcp-kinds .cn-brand').length`)) > 20, "each with a mark of its own", plain);
  check((await tab.js("document.activeElement === document.body || !document.activeElement?.matches('input')")) === true, "and the cursor isn't taken there");
  await shot(tab, "none");

  console.log("\n-- Add's one box");
  await tab.js(fill("q", "zzz", LIST));
  check(await sees(tab, `/No connector named “zzz”\\./.test(${words(LIST)}) && !${LIST}.querySelector('.mcp-kinds')`), "a name nothing has says so");
  await tab.js(fill("q", "exe.dev", LIST));
  check(await sees(tab, `[...${LIST}.querySelectorAll('.mcp-kinds button')].map((b) => b.textContent).join() === 'exe.dev' && !${LIST}.querySelector('.set-rows')`), "a connector named like an address is found by its name");
  await tab.js(fill("q", "http://acme.dev/mcp", LIST));
  await sees(tab, `!!${row(LIST, "acme.dev")}`);
  await tab.js(openRow(row(LIST, "acme.dev")));
  check(await sees(tab, `${words(`${LIST}.querySelector('.auth-err')`)} === 'Only https addresses work.'`), "an address that can't be used says why, under the box");
  await tab.js(fill("q", "mcp.notion.com/mcp", LIST));
  check(await sees(tab, `!!${row(LIST, "Notion")} && !${LIST}.querySelector('.auth-err')`), "one agentbook knows, pasted, has its name and mark");

  console.log("\n-- one that wants no sign-in");
  await tab.js(fill("q", "excali", LIST));
  await sees(tab, `!!${button(LIST, "Connect Excalidraw")}`);
  await tab.js(`${LIST}.querySelector('input[name=q]').focus(), 1`);
  await tab.key("Enter");
  check(await sees(tab, `${TITLE} === 'Excalidraw' && ${TOAST} === 'Excalidraw connected.'`), "Enter connects the one that's left, and its panel opens", await tab.js(`${TITLE} + ' / ' + ${TOAST} + ' / ' + ${words(LIST)}`));
  check(await sees(tab, `!${fact("Account")} && !${fact("Status")} && !!${fact("Reads")}`), "with no account, nothing's said about one");
  await tab.js(press(DLG, "Close"));
  check(await sees(tab, `!${DLG} && /Excalidraw 2 tools on/.test(${words(mine("Excalidraw"))})`), "and it's on the list, with how many tools are on", await tab.js(words(LIST)));

  console.log("\n-- one that's a program");
  await tab.js(press(LIST, "Add connector"));
  await sees(tab, `!!${button(DLG, "Connect Browser MCP")}`);
  await tab.js(press(DLG, "Connect Browser MCP"));
  check(await sees(tab, `${TITLE} === 'Browser MCP' && ${TOAST} === 'Browser MCP connected.' && /^https:\\/\\/chromewebstore\\.google\\.com\\//.test(${fact("Chrome extension")}?.querySelector('a')?.href)`), "Browser MCP is connected at once, and its panel links to the extension it needs", await tab.js(`${TITLE} + ' / ' + ${TOAST} + ' / ' + ${words(DLG)}`));
  check(await sees(tab, `${fact("Browser")}?.querySelector('.is-on').textContent === 'Ask first' && !${fact("Reads")} && !${fact("Changes")} && !${fact("Tools")}`), "with one switch, for its one tool, at Ask first", await tab.js(words(DLG)));
  await shot(tab, "program");
  await tab.js(`[...${fact("Browser")}.querySelectorAll('button')].find((b) => b.textContent === 'Off').click()`);
  check((await until(async () => (await server("Browser MCP"))?.tools[0].switch === "off")) && (await sees(tab, `${fact("Browser")}.querySelector('.is-on').textContent === 'Off'`)), "which turns it Off");
  await tab.js(press(DLG, "Remove"));
  await sees(tab, `/^Remove Browser MCP/.test(${TITLE})`);
  await tab.js(press(DLG, "Remove"));
  check(await sees(tab, `!${DLG} && !${mine("Browser MCP")}`), "and it's removed like any other", await tab.js(words(LIST)));

  console.log("\n-- one with a sign-in page");
  await tab.js(press(LIST, "Add connector"));
  check(await sees(tab, `${TITLE} === 'Add connector' && !!${DLG}.querySelector('input[name=q]') && document.activeElement?.name === 'q'`), "Add opens the same list in a modal, with the cursor in the box");
  check(await tab.js(`!!${button(DLG, "Connect another Excalidraw")}?.querySelector('[aria-label=Connected]')`), "where one you have has a check");
  await shot(tab, "add");
  await tab.js(press(DLG, "Connect Notion"));
  check(await sees(tab, `${TITLE} === 'Notion' && /Notion connected as Acme\\./.test(${TOAST})`, 15e3), "Notion's sign-in page sends you back to the new server's panel", await tab.js(`location.href + ' ' + ${TITLE} + ' / ' + ${TOAST}`));
  check(relay.url && notion.oauth.authorized.at(-1)?.redirect_uri === `${relay.url}/connect`, "by way of the relay");
  check(await sees(tab, `/Acme$/.test(${words(fact("Account"))}) && ${fact("Reads")}.querySelector('.is-on').textContent === 'On' && ${fact("Changes")}.querySelector('.is-on').textContent === 'Ask first'`), "reads start On and changes start Ask first");
  check(await sees(tab, `/Tools 4$/.test(${words(fact("Tools"))}) && /Workspaces All$/.test(${words(fact("Workspaces"))}) && /Machines orchard$/.test(${words(fact("Machines"))}) && /Log No calls today$/.test(${words(fact("Log"))})`), "for all its tools, in every workspace, on this machine", await tab.js(words(DLG)));
  await shot(tab, "panel-new");
  await tab.js(press(DLG, "Close"));

  console.log("\n-- one that wants an app of yours first");
  await tab.js(press(LIST, "Add connector"));
  await sees(tab, `!!${button(DLG, "Connect Gmail")}`);
  await tab.js(press(DLG, "Connect Gmail"));
  check(await sees(tab, `${TITLE} === 'Connect Gmail' && ${DLG}.querySelector('.cmd code')?.textContent === '${relay.url}/connect' && ${DLG}.querySelector('.field-h a')?.textContent === 'Make a Google app'`), "Gmail's says the address to give your Google app, with a link to make one", await tab.js(words(DLG)));
  await shot(tab, "app");
  await tab.js(press(DLG, "Back"));
  check(await sees(tab, `${TITLE} === 'Add connector'`), "Back is the list again");
  await tab.js(press(DLG, "Connect Gmail"));
  await sees(tab, fill("client_id", "hand-client"));
  await tab.js(fill("client_secret", "not-the-secret"));
  await tab.js(press(DLG, "Sign in with Google"));
  check(await sees(tab, `/Gmail isn't connected: .*secret/i.test(${TOAST})`, 15e3), "a wrong secret comes back with why", await tab.js(`location.href + ' ' + ${TOAST}`));
  await sees(tab, `!!${button(LIST, "Add connector")}`);
  await tab.js(press(LIST, "Add connector"));
  await sees(tab, `!!${button(DLG, "Connect Gmail")}`);
  await tab.js(press(DLG, "Connect Gmail"));
  await sees(tab, fill("client_id", "hand-client"));
  await tab.js(fill("client_secret", "hand-secret"));
  const who = gmail.oauth.signinAs;
  const off = `${button(DLG, "Sign in with Google")}?.disabled`;
  gmail.oauth.signinAs = "stay";
  await tab.js(press(DLG, "Sign in with Google"));
  check((await sees(tab, `${off} === true`)) && (await sees(tab, `${off} === false`, 12e3)), "with Google's page opened elsewhere, as agentbook for Mac does, the button can be pressed again");
  gmail.oauth.signinAs = who;
  await tab.js(press(DLG, "Sign in with Google"));
  check(await sees(tab, `${TITLE} === 'Gmail' && /Gmail connected as demo@acme\\.com\\./.test(${TOAST})`, 15e3), "the right one signs in, and opens the panel", await tab.js(`location.href + ' ' + ${TITLE} + ${TOAST} + ${ERR}`));

  console.log("\n-- what agents may do there");
  await tab.js(`[...${fact("Changes")}.querySelectorAll('button')].find((b) => b.textContent === 'Off').click()`);
  check((await until(async () => (await server("Gmail"))?.changes === "off")) && (await sees(tab, `${fact("Changes")}.querySelector('.is-on').textContent === 'Off'`)), "Changes can be Off");
  await tab.js(`[...${fact("Changes")}.querySelectorAll('button')].find((b) => b.textContent === 'Ask first').click()`);
  await until(async () => (await server("Gmail"))?.changes === "ask");
  await tab.js(openRow(fact("Tools")));
  check(await sees(tab, `${TITLE} === 'Gmail tools' && [...${DLG}.querySelectorAll('.conn-panel-h')].map((h) => h.textContent).join() === 'Reads,Changes' && ${DLG}.querySelectorAll('.mcp-pick').length === 9`), "Tools lists each one, its reads over its changes");
  const set = (tool: string, to: string) => tab.js(`(() => { const s = ${DLG}.querySelector('select[aria-label="${tool}"]'); s.value = '${to}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await set("create_draft", "on");
  await set("label_thread", "on");
  await set("create_filter", "off");
  check(await sees(tab, `[...${DLG}.querySelectorAll('.mcp-pick.is-set')].map((s) => s.getAttribute('aria-label')).join() === 'create_draft,label_thread,create_filter'`), "one set apart from its group is bold");
  await tab.js(`${row(DLG, "search_threads")}.querySelector('button').click()`);
  check(await sees(tab, `/Searches and lists email threads\\. Newest first\\./.test(${words(row(DLG, "search_threads"))})`), "its name opens what the server says it does");
  await shot(tab, "tools");
  await tab.js(fill("find", "label"));
  check(await sees(tab, `[...${DLG}.querySelectorAll('.mcp-tools .set-name')].map((e) => e.textContent).join() === 'list_labels,label_thread'`), "Find a tool looks in their names");
  await tab.js(fill("find", "nope"));
  check(await sees(tab, `/No tool named “nope”\\./.test(${words(DLG)})`), "and says when there's none");
  await tab.js(press(DLG, "Back"));
  check(await sees(tab, `/On: create_draft, label_thread Off: create_filter/.test(${words(fact("Changes"))})`), "the panel says which ones, under their group", await tab.js(words(fact("Changes"))));
  const conf = await until(async () => ((s) => (s?.tools.filter((x: Json) => x.apart).length === 3 ? s : null))(await server("Gmail")));
  check(conf?.tools.find((x: Json) => x.name === "create_filter")?.switch === "off", "and that's what's kept");
  await tab.js(openRow(fact("Workspaces")));
  await sees(tab, `${TITLE} === 'Workspaces' && ${DLG}.querySelectorAll('input[type=checkbox]').length === 4`);
  await tab.js(`${row(DLG, "clinic-records")}.querySelector('input').click()`);
  await shot(tab, "workspaces");
  await tab.js(press(DLG, "Back"));
  check((await sees(tab, `/All but clinic-records$/.test(${words(fact("Workspaces"))})`)) && (await until(async () => (await server("Gmail")).workspaces.filter((w: Json) => !w.on).map((w: Json) => w.name).join() === "clinic-records")), "a workspace can be left out", await tab.js(words(fact("Workspaces"))));
  await tab.js(openRow(fact("Machines")));
  check(await sees(tab, `${TITLE} === 'Machines' && /orchard/.test(${words(DLG)})`), "each machine has a switch");
  await tab.js(`${row(DLG, "orchard")}.querySelector('input').click()`);
  await tab.js(press(DLG, "Back"));
  check(await sees(tab, `/Machines None$/.test(${words(fact("Machines"))})`), "off, it's on none");
  await tab.js(openRow(fact("Machines")));
  await sees(tab, `!!${row(DLG, "orchard")}`);
  await tab.js(`${row(DLG, "orchard")}.querySelector('input').click()`);
  await tab.js(press(DLG, "Back"));
  await until(async () => (await server("Gmail")).machines[0].on);
  await shot(tab, "panel");
  await tab.js(press(DLG, "Close"));

  console.log("\n-- an address, with a token");
  await tab.js(press(LIST, "Add connector"));
  await sees(tab, fill("q", acme.mcp));
  await sees(tab, `!!${fact(acme.host)}`);
  await tab.js(openRow(fact(acme.host)));
  check(await sees(tab, `${TITLE} === 'Connect ${acme.host}' && !!${DLG}.querySelector('[name=token][type=password]')`), "a server with no sign-in page asks for a token", await tab.js(words(DLG)));
  await shot(tab, "token");
  await tab.js(fill("token", "wrong"));
  await tab.js(press(DLG, "Connect"));
  check(await sees(tab, `/doesn't take that token/.test(${ERR})`), "one the server refuses is said in the form", await tab.js(ERR));
  await tab.js(fill("token", "acme-token"));
  await tab.js("window.shut = 0; document.addEventListener('close', () => window.shut++, true)");
  await tab.js(press(DLG, "Connect"));
  check(await sees(tab, `${TITLE} === 'Acme internal' && !!${fact("Address")}`), "one the server takes connects, by the server's own name, with its address on the panel", await tab.js(`${TITLE} + ${ERR}`));
  check((await tab.js("window.shut")) === 0, "in the same modal, which never closed");
  await tab.js(press(DLG, "Edit"));
  check(await sees(tab, `${TITLE} === 'Edit Acme internal' && ${DLG}.querySelector('[name=token]')?.placeholder === 'Paste a new token'`), "Edit has the name, and a new token to paste");
  await tab.js(fill("name", "Gmail"));
  await tab.js(press(DLG, "Save"));
  check(await sees(tab, `/Another connector is called Gmail/.test(${ERR})`), "a name another has is refused");
  await tab.js(fill("name", "Acme desk"));
  await tab.js(press(DLG, "Save"));
  check(await sees(tab, `${TITLE} === 'Acme desk' && /Acme desk saved\\./.test(${TOAST})`), "a new one goes back to the panel, renamed", await tab.js(`${TITLE} + ${TOAST} + ${ERR}`));
  await tab.js(press(DLG, "Remove"));
  check(await sees(tab, `/^Remove Acme desk/.test(${TITLE}) && /Agents can't use Acme desk, and the log is deleted\\./.test(${words(DLG)})`), "Remove says what goes", await tab.js(words(DLG)));
  await shot(tab, "remove");
  await tab.js(`[...${DLG}.querySelectorAll('.modal-f button')].at(-1).click()`);
  check(await sees(tab, `!${DLG} && !${mine("Acme desk")}`), "and it's gone");

  console.log("\n-- Linear, one row for its tasks and its agents");
  await post("/api/connectors", { kind: "linear", api_key: "lin_api_test0123456789" });
  await sees(tab, `!!${mine("Linear")}`);
  await tab.js(openRow(mine("Linear")));
  check(await sees(tab, `${TITLE} === 'Linear' && [...${DLG}.querySelectorAll('.conn-panel-h')].some((h) => h.textContent === 'Agents') && !!${fact("Into your Tasks")} && /Tools 3$/.test(${words(fact("Tools"))})`), "Linear's panel has its tasks, and what agents may do under them", await tab.js(words(DLG)));
  await shot(tab, "linear");
  await tab.js(press(DLG, "Remove"));
  check(await sees(tab, `/Agents can't use Linear, and the log is deleted\\. Tasks already here stay\\./.test(${words(DLG)})`), "removing it says both");
  await tab.js(press(DLG, "Close"));

  console.log("\n-- a thread that uses them");
  const project = path.join(t.HOME, "dev", "shop");
  fs.mkdirSync(project, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: project });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/shop.git"], { cwd: project });
  const transcript = path.join(t.HOME, "osprey.jsonl");
  const now = Date.now();
  const at = (s: number) => new Date(now - s * 1000).toISOString();
  const say = (e: object) => fs.appendFileSync(transcript, `${JSON.stringify(e)}\n`);
  const BOOK = "mcp__plugin_agentbook_agentbook__ab_mcp";
  say({ type: "user", timestamp: at(90), message: { role: "user", content: "Answer Ledgerly on seats: 40 from March, same price." } });
  const step = (id: string, s: number, srv: string, tool: string) => {
    say({ type: "assistant", timestamp: at(s), message: { model: "claude-opus-5-6", content: [{ type: "tool_use", id, name: BOOK, input: { action: "call", server: srv, tool, args: {} } }] } });
    say({ type: "user", timestamp: at(s - 1), message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: "3 threads" }] }] } });
  };
  step("c1", 60, "gmail", "search_threads");
  step("c2", 50, "Linear", "ListIssues");
  await t.hello({ proc: "box-2", label: "heron", session_id: "sess-b", cwd: project, root: project, transcript });
  await until(async () => (await get("/api/sessions/sess-b")).id === "sess-b");
  const mcp = async (srv: string, tool: string, args: Json, more: Json = {}) => {
    const r = await req("POST", "/api/mcp?proc=box-2", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_mcp", arguments: { action: "call", server: srv, tool, args, ...more } } } });
    return (r.result?.content || []).map((c: Json) => c.text || "").join("\n") as string;
  };
  check(/search_threads did it for demo@acme\.com/.test(await mcp("gmail", "search_threads", { query: "seats" })), "a read goes through");
  const body = "Hi Maria,\n\n40 seats from March 1, up from 32. Please keep the annual price we have now.\n\nDemo";
  const email = { to: "maria@ledgerly.com", subject: "Re: Seats from March", body };
  check(/^Not run yet:/.test(await mcp("gmail", "send_message", email)), "a change waits for its person");
  const asked = async () => ((await stateOf(get)).questions || []).find((q: Json) => q.mcp && !q.answered);
  const first = await until(asked);

  const ASK = "document.querySelector('.ask[data-ask]')";
  await tab.go("#/threads/sess-b?page=1");
  check(await sees(tab, `/^Wants to use Gmail/.test(${words(`${ASK}?.querySelector('.ask-flag')`)})`), "the thread asks, by the server's name", await tab.js("document.body.innerText.slice(0, 900)"));
  check((await tab.js(`[...${ASK}.querySelectorAll('.mcp-args dt')].map((e) => e.textContent).join() + '|' + [...${ASK}.querySelectorAll('.mcp-args dd')].map((e) => e.textContent).join('|')`)) === `to,subject,body|maria@ledgerly.com|Re: Seats from March|${body}`, "with everything the call would send, as words");
  check(await tab.js(`/send_message as demo@acme\\.com/.test(${words(ASK)}) && [...${ASK}.querySelectorAll('button')].map((b) => b.textContent.trim()).join() === 'Allow,Always allow,Deny'`), "as whom, and three answers: no Skip", await tab.js(words(ASK)));
  check(await sees(tab, `[...document.querySelectorAll('.mcp-sp')].some((e) => e.textContent.trim() === 'Gmail' && !!e.querySelector('svg path[fill=currentColor]') && e.nextElementSibling?.textContent === 'search_threads')`), "its steps have the server's mark and name, then the tool", await tab.js("[...document.querySelectorAll('.steps li, .live')].map((e) => e.innerText).join(' / ')"));
  await tab.js(`${ASK}?.scrollIntoView({ block: 'center' }), 1`);
  await shot(tab, "thread-ask");
  phone = await t.openTab(cookie, 390, 844);
  await phone.go("#/threads/sess-b?page=1");
  await sees(phone, `!!${ASK}`);
  await phone.js(`${ASK}?.scrollIntoView({ block: 'center' }), 1`);
  await shot(phone, "phone-thread-ask");

  // The same question in the other ways to see your threads.
  const view = async (v: string, hash: string) => {
    await tab.js(`localStorage.setItem('agentbook.feedView', '${v}'), 1`);
    await tab.go(hash);
  };
  const BOX = "document.querySelector('[data-row-ask=\"sess-b\"]')";
  await view("compact", "#/");
  check(await sees(tab, `!!${BOX}?.querySelector('.mcp-args') && /Wants to use Gmail/.test(${words(BOX)}) && !!${button(BOX, "Always allow")} && !${button(BOX, "Skip")}`), "a compact row has the whole call under it, with its answers", await tab.js(words(BOX)));
  await shot(tab, "compact");
  await tab.js(press(BOX, "Show less"));
  check(await sees(tab, `/Wants to use Gmail send_message/.test(${words(BOX)}) && !!${button(BOX, "Show all")} && !${button(BOX, "Allow")}`), "folded, it has none: only Show all", await tab.js(words(BOX)));
  await shot(tab, "compact-less");
  await view("board", "#/");
  const CARD = "document.querySelector('.bcard-ask')";
  check(await sees(tab, `/Allow send_message on Gmail\\?/.test(${words(CARD)}) && /Answer$/.test(${words(CARD)}) && !${button(CARD, "Allow")}`), "a card on the board opens the thread to answer", await tab.js(words(CARD)));
  await shot(tab, "board");
  await view("chat", "#/?open=sess-b");
  const CHAT = "document.querySelector('.cm-asks')";
  check(await sees(tab, `!!${CHAT}?.querySelector('.mcp-args') && [...document.querySelectorAll('[data-chat-answers] button')].map((b) => b.textContent).join() === 'Allow,Always allow,Deny'`), "in the chat, the call is in the bubble and its answers over the box", await tab.js("document.querySelector('main')?.innerText.slice(0, 900)"));
  await shot(tab, "chat");
  await view("cards", "#/threads/sess-b?page=1");
  await sees(tab, `!!${ASK}`);
  await tab.js(press(ASK, "Allow"));
  check(await sees(tab, `!${ASK} && /wanted to use Gmail/.test(document.body.innerText) && [...document.querySelectorAll('.cmt-ask .is-picked b')].some((b) => b.textContent === 'Allow')`), "answered, it stays in the conversation, with what was picked", await tab.js("document.querySelector('.cmt-ask')?.innerText"));
  check(!(await asked()), "and nothing waits any more");
  await tab.js("document.querySelector('.cmt-ask')?.scrollIntoView({ block: 'center' }), 1");
  await shot(tab, "thread-answered");
  const went = await mcp("gmail", "send_message", email, { approved: first?.id });
  check(/sent to maria@ledgerly\.com/.test(went), "the agent's call goes through, once", went);
  check(/^Not run yet:/.test(await mcp("gmail", "send_message", { ...email, subject: "Again" })), "another has to ask again");
  await until(asked);
  await tab.go("#/threads/sess-b?page=1");
  await sees(tab, `!!${ASK}`);
  await tab.js(press(ASK, "Always allow"));
  check(await until(async () => (await server("Gmail")).tools.find((x: Json) => x.name === "send_message")?.switch === "on"), "Always allow turns that tool on for every agent");

  console.log("\n-- its log");
  await tab.go(SETTINGS);
  await sees(tab, `!!${mine("Gmail")}`);
  await tab.js(openRow(mine("Gmail")));
  check(await sees(tab, `/Log 2 calls today$/.test(${words(fact("Log"))})`), "the panel counts today's calls", await tab.js(words(DLG)));
  await tab.js(openRow(fact("Log")));
  check(await sees(tab, `${TITLE} === 'Log' && ${DLG}.querySelectorAll('.mcp-log li').length === 2`), "the log has each call, once: the one that asked is the one that ran", await tab.js(words(DLG)));
  check(await tab.js(`/send_message .*0\\.\\d s/.test(${words(`${DLG}.querySelector('.mcp-log')`)}) && !!${DLG}.querySelector('.mcp-log a[href^="#/threads/sess-b"]')`), "with how long the server took, and a link to the thread", await tab.js(words(DLG)));
  await shot(tab, "log");
  await tab.js(press(DLG, "Close"));

  console.log("\n-- a sign-in that ended");
  sentry.oauth.signinAs = "acme";
  await tab.js(press(LIST, "Add connector"));
  await sees(tab, `!!${button(DLG, "Connect Sentry")}`);
  await tab.js(press(DLG, "Connect Sentry"));
  await sees(tab, `${TITLE} === 'Sentry'`, 15e3);
  await tab.js(press(DLG, "Close"));
  sentry.signOut();
  const ended = await mcp("sentry", "search_issues", { query: "slow" });
  check(/^Sentry signed agentbook out\./.test(ended), "an agent hears its person has to sign in again", ended);
  check(await sees(tab, `/Signed out/.test(${words(mine("Sentry"))}) && !!${button(mine("Sentry"), "Sign in to Sentry")}`), "the row says so, with the way back in", await tab.js(words(LIST)));
  check((await tab.js(`[...${LIST}.querySelectorAll('.set-name')].map((e) => e.textContent).join()`)) === "Linear,Gmail,Notion,Sentry,Excalidraw", "the list has what brings work in, then the tools in the order Add has them", await tab.js(`[...${LIST}.querySelectorAll('.set-name')].map((e) => e.textContent).join()`));
  await shot(tab, "list");
  await tab.js(openRow(mine("Sentry")));
  check(await sees(tab, `/^Status Signed out Sign in$/.test(${words(fact("Status"))})`), "and its panel", await tab.js(words(DLG)));
  await shot(tab, "signed-out");
  await tab.js(press(DLG, "Close"));
  await sees(tab, `!${DLG}`);
  await tab.js(press(mine("Sentry"), "Sign in to Sentry"));
  check(await sees(tab, `/Signed in to Sentry\\./.test(${TOAST}) && /Sentry acme 3 tools on/.test(${words(mine("Sentry"))})`, 15e3), "Sign in on the row goes to its page and back", await tab.js(`${TOAST} + ' / ' + ${words(LIST)}`));

  console.log("\n-- one that turns the person down");
  await tab.js(press(LIST, "Add connector"));
  await sees(tab, `!!${button(DLG, "Connect another Notion")}`);
  notion.oauth.signinAs = "deny";
  await tab.js(press(DLG, "Connect another Notion"));
  check(await sees(tab, `/Notion isn't connected: you pressed Deny\\./.test(${TOAST}) && !${DLG}`, 15e3), "Deny there comes back with nothing changed", await tab.js(`${TOAST} + ${TITLE}`));

  console.log("\n-- on a phone");
  await phone.go(SETTINGS);
  await sees(phone, `!!${mine("Gmail")}`);
  await shot(phone, "phone-list");
  await phone.js(press(LIST, "Add connector"));
  await sees(phone, `!!${button(DLG, "Connect Slack")}`);
  await shot(phone, "phone-add");
  await phone.js(press(DLG, "Close"));
  await phone.js(openRow(mine("Gmail")));
  await sees(phone, `/On: create_draft/.test(${words(DLG)})`);
  await shot(phone, "phone-panel");
  await phone.js(openRow(fact("Tools")));
  await sees(phone, `${TITLE} === 'Gmail tools'`);
  await shot(phone, "phone-tools");
  await phone.js(press(DLG, "Back"));
  await sees(phone, `!!${fact("Log")}`);
  await phone.js(openRow(fact("Log")));
  await sees(phone, `!!${DLG}?.querySelector('.mcp-log li')`);
  await shot(phone, "phone-log");

  check(!wordy.size, "no screen says “it”", [...wordy].join("\n      "));
  check(!t.errors.length, "no error in the page", t.errors.slice(0, 3).join("\n      "));
} finally {
  for (const r of [gmail, notion, sentry, draw, acme, issues, relay]) r.close();
  await linear.close?.();
  await t.end();
}
