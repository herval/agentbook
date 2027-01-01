#!/usr/bin/env node
// agentbook's channel in Hermes, in Chrome: the machine's Agents table has a Channel button beside Hermes, whose dialog
// installs the plugin and says how the channel is; with it on, the composer sends Hermes's threads to the gateway unless
// another place is picked or named, what Hermes asks there can be allowed from then on, files Hermes hands over show
// in the reply that says so, and what its self-improvement review changed shows with Thinking on alone. Another machine has a Hermes too, on the page first, so this one's is "tower~hermes" there.
// Run: node test/hermes-channel-ui.ts
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import { hermesHome } from "./harness-hermes.ts";
import { stateOf } from "./harness-state.ts";

let H: ReturnType<typeof hermesHome>;
const t = await start("hermes-channel", 7840, 25, (home) => {
  H = hermesHome(home, path.join(home, "dev", "app"));
  fs.renameSync(H.HERMES_HOME, `${H.HERMES_HOME}-later`); // until laptop's Hermes is on the page
  return { AGENTBOOK_MACHINE: "tower", ...H.env };
});
let gateway: ReturnType<typeof H.gateway>;
try {
  const open = `document.querySelector('dialog[open][aria-label="agentbook channel"]')`;
  const has = (words: string) => `${open}?.textContent.includes(${JSON.stringify(words)})`;
  const press = (label: string) => `(() => { const b = [...(${open}?.querySelectorAll("button") || [])].find((x) => x.textContent === ${JSON.stringify(label)} && !x.disabled); return b ? (b.click(), true) : null; })()`;
  const asked = await t.req("POST", "/api/devices/start", { body: { name: "laptop" } });
  await t.req("POST", "/api/devices/approve", { cookie: t.cookie, body: { code: asked.code } });
  const { token } = await t.req("GET", `/api/devices/poll?poll=${encodeURIComponent(asked.poll)}`);
  const hello = { kind: "agent.hello", seq: 1, at: new Date().toISOString(), args: { agent: "hermes", agent_name: "Hermes", kind: "hermes" } };
  await fetch(`${t.URL}/api/cli/ops`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ ops: [hello] }) });
  fs.renameSync(`${H.HERMES_HOME}-later`, H.HERMES_HOME);
  const ids = async () => (await t.req("GET", "/api/people/oscar", { cookie: t.cookie })).agents?.filter((a: { kind: string }) => a.kind === "hermes").map((a: { id: string }) => a.id).sort().join();
  check(await until(async () => (await ids()) === "hermes,tower~hermes"), "two machines have a Hermes, and this one's id has its machine in front", String(await ids()));

  const tab = await t.openTab();
  await tab.go("#/people/oscar/agents");
  const button = `[...document.querySelectorAll('.machine-agents-table tr')].filter((x) => [...x.querySelectorAll("button")].some((b) => b.textContent === "Channel"))`;
  check(await until(() => tab.js(`${button}.length === 1 && ${button}[0].textContent.includes("Hermes")`)), "Hermes has a Channel button, and nothing else does", String(await tab.js("document.body.innerText.slice(0, 700)")));
  await tab.shot("channel-table");
  await tab.js(`[...${button}[0].querySelectorAll("button")].find((b) => b.textContent === "Channel").click()`);
  check(await until(() => tab.js(has("Not installed"))), "its dialog says the channel isn't installed");
  check(await tab.js(`${open}.querySelectorAll(".modal-body button").length === 1`), "with one button");
  await tab.shot("channel-off");
  fs.writeFileSync(path.join(H.FAKE, "plugins-fail"), "");
  await tab.js(press("Install"));
  check(await until(() => tab.js(has("Plugin 'agentbook' was refused."))), "an install Hermes refuses says why");
  check(!(await tab.js(has("Gateway off"))) && !fs.existsSync(H.PLUGIN), "and leaves nothing in Hermes's plugins folder");
  await tab.shot("channel-refused");
  fs.renameSync(path.join(H.FAKE, "plugins-fail"), path.join(H.FAKE, "plugins-failed"));
  gateway = H.gateway();
  check(await until(() => tab.js(press("Install"))), "Install can be pressed again");
  check(await until(() => tab.js(`${has("On")} && !${has("Not installed")} && ${has("Remove")}`)), "and the channel is on", String(await tab.js(`${open}?.innerText`)));
  await tab.shot("channel-on");

  // ---------- a thread in the gateway ----------
  const shop = await t.req("POST", "/api/workspaces", { cookie: t.cookie, body: { name: "Shop", folder: { machine: "tower", path: t.project } } });
  await tab.go("#/");
  // The composer's own, not those under a thread's box: a gateway thread's has Admin.
  const pick = (id: string) => `document.querySelector('[data-launch] [data-pk$=":${id}"] button')`;
  const row = (words: string) => `[...document.querySelectorAll('[role="menu"] [data-pk-value]')].find((x) => x.textContent.includes(${JSON.stringify(words)}))`;
  await until(() => tab.js(`!!${pick("agent")}`));
  // The settings chip's panel, and the switch or the list in it.
  const set = async (key: string) => {
    await tab.js(`document.querySelector('.run-menu') || ${pick("agent")}.click()`);
    await until(() => tab.js(`(() => { const x = document.querySelector('.run-menu [data-set="${key}"]'); x?.matches("button") && x.click(); return !!x; })()`));
  };
  const access = (picked = false) => `[...document.querySelectorAll('.run-menu [data-set="mode"] button${picked ? '[aria-checked="true"]' : ""}')].map((x) => x.textContent).join("|")`;
  const shut = () => tab.js("document.querySelector('.run-menu') && document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await set("agent");
  check(await until(() => tab.js(`${row("Hermes")} ? (${row("Hermes")}.click(), true) : null`)), "Hermes can be picked for a thread");
  const at = `document.querySelector('[data-launch] [data-pk$=":ws"]')?.textContent`;
  const goes = async (where: string) => {
    if (!(await until(() => tab.js(`${at} === ${JSON.stringify(where)}`), 8000))) return false;
    await set("mode");
    const ok = await until(() => tab.js(`(${access(true)} === "Set in Hermes") === ${where === "Hermes gateway"}`), 8000);
    await shut();
    return !!ok;
  };
  const choose = async (kind: string, words: string) => {
    if (kind === "ws") await until(() => tab.js(`${pick(kind)} ? (${pick(kind)}.click(), true) : null`));
    else await set(kind);
    return until(() => tab.js(`${row(words)} ? (${row(words)}.click(), true) : null`));
  };
  check(await goes("Hermes gateway"), "and goes to the gateway unless told otherwise, with no mode of agentbook's", String(await tab.js(at)));
  await tab.shot("gateway-default");
  await set("mode");
  const startModes = await tab.js(access());
  check(/^Set in Hermes\|Admin/.test(String(startModes)) && String(startModes).split("|").length === 2 && !/never asks/.test(String(startModes)), "but Admin, beside what's set in Hermes", String(startModes));
  await tab.shot("gateway-start-admin");
  await shut();
  await tab.js(`${pick("ws")}.click()`);
  check(await until(() => tab.js(`!!${row("Hermes gateway")} && !!${row("Shop")}`)), "the workspaces are beside it");
  await tab.shot("gateway-menu");
  await tab.js(`${row("Shop")}.click()`);
  check(await goes("Shop"), "one you pick is where the thread goes, with a mode");
  await tab.go("#/");
  check(await goes("Shop"), "and still is after a reload");
  await choose("ws", "Hermes gateway");
  check(await goes("Hermes gateway"), "picking the gateway goes back to it");
  await tab.go(`#/workspaces/${shop.id}`);
  check(await choose("agent", "Hermes") && await goes("Shop"), "a workspace's own page starts threads in that workspace", String(await tab.js(at)));
  await tab.shot("gateway-workspace-page");
  await choose("ws", "Hermes gateway");
  check(await goes("Hermes gateway"), "unless you pick the gateway there");
  await choose("agent", "Claude");
  check(await goes("Shop"), "where another agent still has that workspace", String(await tab.js(at)));
  await choose("agent", "Hermes");
  const plan = await t.req("POST", "/api/pages", { cookie: t.cookie, body: { title: "Plan" } });
  await tab.go(`#/pages/${plan.id}`);
  check(await until(() => tab.js(`!!${pick("agent")} && !!${at}`), 8000) && !/gateway/.test(String(await tab.js(at))), "a page's threads work in a folder", String(await tab.js(at)));
  await tab.go("#/");
  check(await goes("Hermes gateway"), "and the feed in the gateway still", String(await tab.js(at)));
  await choose("agent", "Claude");
  check(await goes("Shop"), "another agent keeps its workspace", String(await tab.js(at)));
  await choose("agent", "Hermes");
  await goes("Hermes gateway");
  // The models Hermes lists, under who serves them; the one it starts on is marked.
  const listed = `[...document.querySelectorAll('[role="menu"] .pk-div, [role="menu"] [data-pk-value]')].map((x) => x.innerText.replace(/\\s+/g, " ").trim()).join("|")`;
  const MODELS = "ChatGPT|gpt-6.3-astra default|gpt-6-luna|Nous Portal|gpt-6-luna|dear-1|shut-1|My relay|llama3:8b";
  await set("model");
  check(await until(async () => (await tab.js(listed)) === MODELS), "its models are in the settings chip, by who serves them", String(await tab.js(listed)));
  await tab.shot("model-new-post");
  await tab.js(`${row("llama3:8b")}.click()`);
  await shut();
  check(await until(() => tab.js(`${pick("agent")}.textContent.includes("llama3:8b")`)), "and the chip says the one you pick", String(await tab.js(`${pick("agent")}.textContent`)));
  await tab.click(".compose ab-box, .compose [contenteditable], .compose textarea");
  await tab.type("Delete the build folder");
  await tab.shot("gateway-typed");
  await tab.js(`[...document.querySelectorAll('.compose button')].find((b) => /Start/.test(b.textContent + (b.getAttribute("aria-label") || ""))).click()`);
  const heard = await until(async () => H.lines("gateway.jsonl").find((x) => x.text?.startsWith("Delete the build folder")));
  check(heard, "Start thread goes to the gateway");
  const before = H.lines("gateway.jsonl").filter((x) => x.text).at(-2)?.text;
  check(before === "/model llama3:8b --provider custom:relay --session", "on that model", before);
  const id = await until(async () => (await stateOf((p) => t.req("GET", p, { cookie: t.cookie }))).sessions?.find((s: { title?: string }) => s.title?.startsWith("Delete the build folder"))?.id);
  await tab.go(`#/threads/${id}`);
  check(await until(() => tab.js(`document.body.innerText.includes("rm -rf build")`)), "and what Hermes asks is on its thread", String(await tab.js("document.body.innerText.slice(0, 700)")));
  await tab.shot("gateway-asks");
  const card = `document.querySelector('.ask-acts')`;
  const said = String(await tab.js(`${card}?.innerText`));
  check(/Allow\s+Always allow\s+Deny/.test(said) && said.includes("Always allow covers every “recursive delete” in Hermes"), "with Always allow, and what that covers", said);

  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/people/oscar/agents");
  await until(() => phone.js(`${button}.length === 1`));
  await phone.shot("channel-phone");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "the table fits a phone");
  await phone.go(`#/threads/${id}`);
  await until(() => phone.js(`!!${card}`));
  await phone.js(`${card}.scrollIntoView({ block: "center" })`);
  await phone.shot("always-phone");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "and so does the card that asks");
  await tab.js(`[...${card}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Always allow").click()`);
  check(await until(async () => H.lines("gateway.jsonl").some((x) => x.choice === "always")), "pressing it tells Hermes always");
  // One left unanswered for as long as Hermes waits (its approvals.timeout) closes, saying so, with nothing to press.
  const settings = path.join(H.HERMES_HOME, "config.yaml");
  const kept = fs.existsSync(settings) ? fs.readFileSync(settings, "utf8") : null;
  fs.writeFileSync(settings, `${kept || ""}\napprovals:\n  timeout: 2\n`);
  await until(async () => (await t.req("GET", `/api/sessions/${id}`, { cookie: t.cookie })).busy === false);
  await t.req("POST", `/api/sessions/${id}/messages`, { cookie: t.cookie, body: { text: "Delete the build folder, unanswered" } });
  const expired = `[...document.querySelectorAll("[data-answered]")].find((x) => x.innerText.includes("Expired after"))`;
  check(await until(() => tab.js(`/Expired after \\d+ seconds\\. Hermes took that as Deny\\./.test(${expired}?.innerText)`)), "one nobody answers says it expired, and what Hermes made of that", String(await tab.js(`${expired}?.innerText`)));
  check(await tab.js(`!!${expired} && !/Allow/.test(${expired}.innerText) && !document.querySelector(".ask-acts")`), "with no Allow left on the thread", String(await tab.js(`${expired}?.innerText`)));
  await tab.shot("gateway-expired");
  if (kept === null) fs.rmSync(settings);
  else fs.writeFileSync(settings, kept);
  // Its mode is Hermes's to set, so its panel's Access has Admin (shared/admin.ts) and nothing else of agentbook's.
  const chip = `document.querySelector('[data-pk="thread:${id}:agent"] button')`;
  await until(() => tab.js(`${chip} ? (${chip}.click(), true) : null`));
  const modes = await until(() => tab.js(`${access()} || null`));
  check(/^Set in Hermes\|Admin/.test(String(modes)) && String(modes).split("|").length === 2 && !/never asks/.test(String(modes)), "a gateway thread's Access has Admin, beside what's set in Hermes", String(modes));
  await tab.shot("gateway-admin");
  const setAccess = (value: string) => tab.js(`document.querySelector('.run-menu [data-set="mode"] [data-pk-value="${value}"]').click()`);
  await setAccess("admin");
  const isOn = async () => (await t.req("GET", `/api/sessions/${id}`, { cookie: t.cookie })).admin === true;
  check(await until(isOn) && await until(() => tab.js(`!!${chip}?.querySelector('[data-access="admin"]')`)), "picked, the thread is on Admin", String(await tab.js(`${chip}?.getAttribute("aria-label")`)));
  await setAccess("");
  check(await until(async () => !(await isOn())) && await until(() => tab.js(`!!${chip} && !${chip}.querySelector("[data-access]")`)), "and off it again", String(await tab.js(`${chip}?.getAttribute("aria-label")`)));
  await shut();

  // ---------- its model ----------
  await until(async () => !(await t.req("GET", `/api/sessions/${id}`, { cookie: t.cookie })).busy);
  const openModels = async (on: typeof tab) => {
    await until(() => on.js(`${chip} ? (document.querySelector(".run-menu") || ${chip}.click(), true) : null`));
    await until(() => on.js(`(() => { const x = document.querySelector('.run-menu [data-set="model"]'); return x ? (x.click(), true) : null; })()`));
    return until(() => on.js(`!!${row("llama3:8b")}`));
  };
  check(await openModels(tab), "a thread's chip has them too", String(await tab.js("document.querySelector('.run-menu')?.innerText")));
  const now = String(await tab.js(listed));
  check(now === MODELS.replace(" default", ""), "in the same order", now);
  check(await tab.js(`${row("llama3:8b")}.getAttribute("aria-checked") === "true"`), "with the one the thread is on ticked", String(await tab.js(`${row("llama3:8b")}.outerHTML`)));
  await tab.shot("model-thread");
  await tab.js(`${row("gpt-6.3-astra")}.click()`);
  await shut();
  const picked = async () => (await t.req("GET", `/api/sessions/${id}`, { cookie: t.cookie })).model_pick;
  check((await until(async () => (await picked()) === "gpt-6.3-astra")) && (await until(() => tab.js(`${chip}.textContent.includes("gpt-6.3-astra")`))), "one picked there is the thread's next", String(await tab.js(`${chip}?.textContent`)));
  await phone.go(`#/threads/${id}`);
  check(await openModels(phone), "and on a phone");
  await phone.shot("model-phone");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "where the list fits");

  // ---------- files it hands over ----------
  const write = async (text: string, reply: string) => {
    await t.req("POST", `/api/sessions/${id}/messages`, { cookie: t.cookie, body: { text } });
    return until(async () => (await t.req("GET", `/api/sessions/${id}`, { cookie: t.cookie })).messages?.some((m: { from: string; text: string }) => m.from === "agent" && m.text === reply));
  };
  check((await write("Attach the videos", "Attached both here.")) && (await write("Learn from that", "Done: Learn from that")), "Hermes hands over two videos, and goes on");
  check((await until(async () => !(await picked()))) && H.lines("gateway.jsonl").some((x) => x.text === "/model gpt-6.3-astra --provider openai-codex --session"), "on the model picked for its next turn", String(await picked()));
  // Its reply's bubble: the files in it.
  const inReply = `JSON.stringify([...([...document.querySelectorAll('.cmt-agent')].find((x) => x.textContent.includes("Attached both here."))?.querySelectorAll("a.file") || [])].map((x) => x.dataset.name))`;
  const both = '["cut.mp4","cut-hands.mp4"]';
  for (const [where, on, at] of [["its thread's page", tab, `#/threads/${id}?page=1`], ["a phone", phone, `#/threads/${id}?page=1`], ["its card on the feed", tab, "#/?sort=activity"]] as const) {
    await on.go(at);
    check(await until(async () => (await on.js(inReply)) === both), `on ${where}, the reply has both, though newer messages came after`, String(await on.js(`${inReply} + document.querySelector("#convo, .comments")?.innerText`)));
    await on.shot(`files-${where.replace(/\W+/g, "-")}`);
  }

  // ---------- what its self-improvement review changed ----------
  const note = `document.body.innerText.includes("Skill 'readme' patched")`;
  const thinking = `document.querySelector("[data-thinking]")`;
  check(!(await tab.js(note)), "its card on the feed says nothing of what Hermes learned");
  await tab.go(`#/threads/${id}?page=1`);
  const order = `[...document.querySelectorAll("#convo .cmt")].map((x) => x.textContent.includes("Done: Learn from that") ? "reply" : x.textContent.includes("Skill 'readme' patched") ? "note" : "").filter(Boolean).join()`;
  check(await until(async () => (await tab.js(order)) === "reply,note"), "its thread's page does, under the reply, with Thinking on", String(await tab.js(order)));
  await tab.shot("note-thinking-on");
  await tab.js(`${thinking}.click()`);
  check((await until(() => tab.js(`!(${note})`))) && (await tab.js(order)) === "reply", "and not with Thinking off", String(await tab.js(order)));
  await tab.shot("note-thinking-off");
  await tab.js(`${thinking}.click()`);
  check(await until(() => tab.js(note)), "until Thinking is on again");
  gateway.kill();
  await tab.go("#/people/oscar/agents");
  await until(() => tab.js(`${button}.length === 1`));
  await tab.js(`[...${button}[0].querySelectorAll("button")].find((b) => b.textContent === "Channel").click()`);
  check(await until(() => tab.js(`${has("Gateway off")} && ${has("hermes gateway start")}`)), "with its gateway off, the dialog has the command that starts one");
  await tab.shot("channel-waiting");
  await tab.go("#/");
  check(await goes("Shop"), "and new threads go to a workspace again, over ACP", String(await tab.js(at)));
  check(!t.errors.length, "no browser exceptions", t.errors.join("\n"));
} catch (e) {
  check(false, `it ran to the end (${e.stack})`);
} finally {
  gateway?.kill();
  await t.end();
}
