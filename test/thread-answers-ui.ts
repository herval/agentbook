#!/usr/bin/env node
// Who's in a thread, in its box's @ list: its conversation's agents and the threads in its tabs, by name, at a message's
// start and further on; and a question that another agent answered (ab_answer), which says so on its card. In Chrome, on a
// real test server.
// Run: node test/thread-answers-ui.ts
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("thread-answers-ui", 7560, 10);
try {
  const get = (p: string) => t.req("GET", p, { cookie: t.cookie });
  const post = (p: string, body: object) => t.req("POST", p, { body, cookie: t.cookie });
  const thread = async (label: string, agent = "Claude") => {
    await t.hello({ proc: `p-${label}`, label, agent, session_id: `sess-${label}`, cwd: t.project });
    return `sess-${label}`;
  };
  // swallow, with Codex heron as its guest; it started wren and robin, and robin asks something. finch isn't in it.
  const host = await thread("swallow");
  const guest = await thread("heron", "Codex");
  const wren = await thread("wren");
  const robin = await thread("robin");
  await thread("finch");
  await post(`/api/sessions/${host}/guests`, { thread: guest, text: "@heron look at the schema" });
  for (const id of [wren, robin]) check((await post(`/api/sessions/${id}/from`, { from: host })).status === 200, `${id} was started from ${host}`);
  const asks = (proc: string, body: object) => t.req("POST", `/api/procs/${proc}/questions`, { body });
  const options = [{ label: "Postgres", detail: "Fits the rest" }, { label: "SQLite" }];
  const db = await asks("p-robin", { title: "Which database?", kind: "choice", options });

  const tab = await t.openTab(t.cookie, 1280, 900);
  const box = ".cmt-form ab-box";
  const open = async (id: string) => {
    await tab.go(`#/threads/${id}`);
    await until(() => tab.js(`!!document.querySelector('${box}')`), 6000);
    // The page opens at the tab of one that asks something: the thread's own is what this is about.
    if (await tab.js(`!!document.querySelector('[data-sub-tabs="${id}"] [data-sub-tab=""][aria-selected="false"]')`)) await tab.click(`[data-sub-tabs="${id}"] [data-sub-tab=""]`);
    await tab.click(box);
  };
  const list = async (typed: string) => {
    await tab.type(typed);
    await until(() => tab.js("!!document.querySelector('#mention-pop .mp-row')"), 3000);
    await sleep(150);
    return tab.js(`[...document.querySelectorAll('#mention-pop .mp-rows > *')].map((e) => e.classList.contains('mp-h') ? '# ' + e.firstChild.textContent : e.querySelector('.mp-name')?.textContent)`) as Promise<string[]>;
  };
  const empty = () => tab.js("document.execCommand('selectAll'); document.execCommand('delete')");
  const section = (rows: string[], n: number) => {
    const heads = rows.flatMap((r, i) => (r?.startsWith("# ") ? [i] : []));
    return rows.slice(heads[n] + 1, heads[n + 1]);
  };
  const messages = async (id: string) => ((await get(`/api/sessions/${id}`)).messages || []).filter((m: Json) => m.from === "human").map((m: Json) => m.text) as string[];
  const send = () => tab.click('.cmt-form button[type="submit"]:not([data-how="side"])');
  const hint = () => tab.js("document.querySelector('.cmt-form .to-hint')?.textContent || ''") as Promise<string>;

  await open(host);
  let rows = await list("@");
  await tab.shot("at-start");
  const first = section(rows, 0);
  check(["Claude", "Codex", "robin", "wren"].every((n) => first.some((x) => x.includes(n))) && !first.some((x) => x.includes("finch")), "@ at a message's start lists the thread's agents and its tabs' threads first", rows.join(" | "));
  check(first.findIndex((x) => x.includes("robin")) < first.findIndex((x) => x.includes("wren")), "the one that needs you before the other", first.join(" | "));
  check(rows.filter((r) => r?.includes("robin")).length === 1, "each once", rows.join(" | "));
  await tab.key("Escape");
  await empty();
  rows = await list("Ask @");
  await tab.shot("further-on");
  const mid = section(rows, 0);
  check(["Codex", "robin", "wren"].every((n) => mid.some((x) => x.includes(n))) && !rows.some((r) => r?.startsWith("# Bring")), "further on, they're first there too, with nobody to bring in", rows.join(" | "));
  await tab.key("Escape");
  await empty();
  rows = await list("Pick one for @robin");
  check(section(rows, 0)[0]?.includes("robin"), "a name typed further on finds the thread", rows.join(" | "));
  await tab.key("Enter");
  await tab.type("whatever fits the importer");
  await send();
  const said = await until(async () => (await messages(host)).find((m) => m.includes("whatever fits the importer")), 6000);
  check(!!said && said.includes(`@thread:${robin}`), "sent, the message goes to the thread's agent and names the other by its id", said || "");
  // A message that starts with one of the tabs' names is to that thread.
  await list("@robin");
  await tab.key("Enter");
  await tab.type("hold off for a minute");
  check(/robin/.test(await hint()) && !/joins/.test(await hint()), "one it starts with is who it's to", await hint());
  await empty();

  // The agent that was asked to picks, and robin's card says who did.
  await open(robin);
  await tab.shot("open-question");
  const r = await t.req("POST", "/api/procs/p-swallow/thread/answer", { body: { thread: "robin", answer: "Postgres" } });
  check(r.status === 200, "swallow's agent answers robin's question", r.text);
  const picked = await until(() => tab.js(`document.querySelector('[data-answered="${db.id}"] .is-picked')?.textContent`), 6000) as string | null;
  await tab.shot("answered");
  check(!!picked && picked.includes("Postgres") && /Claude swallow picked this/.test(picked), "its card shows the option, and which agent picked it", String(picked));
  const words = await asks("p-robin", { title: "What should the table be called?", kind: "text" });
  await sleep(20);
  await post(`/api/sessions/${host}/messages`, { text: `Name the table for @thread:${robin}` });
  await t.req("POST", "/api/procs/p-swallow/thread/answer", { body: { thread: "robin", answer: "import_staging" } });
  const named = await until(() => tab.js(`document.querySelector('[data-answered="${words.id}"] .answer')?.textContent`), 6000) as string | null;
  await tab.shot("answered-words");
  check(!!named && named.includes("import_staging") && /Claude swallow answered/.test(named), "and an answer in words says who wrote it", String(named));

  // From a thread another one started: that one, its guests and its others.
  await open(wren);
  rows = await list("Ask @");
  const up = section(rows, 0);
  check(["swallow", "robin", "heron"].every((n) => up.some((x) => x.includes(n))), "in a thread another started, @ lists that thread, its guest and its other threads", rows.join(" | "));
  await tab.key("Escape");
  await empty();
  check(!t.errors.length, "no browser errors", t.errors.join("\n"));
} catch (e) {
  check(false, "agents in a thread, in Chrome", String((e as Error).stack || e));
} finally {
  await t.end();
}
