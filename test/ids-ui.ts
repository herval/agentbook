#!/usr/bin/env node
// Ids in the page, in a browser: no name goes in one (plugin/shared/ids.ts's uuidv7), so a person never reads one. In a
// doc and in a comment on it, an artifact, a doc, a group and a task named by their ids show as their titles, ones that
// are gone as what they were, a word after an @ as it's written; the doc's text stays as it was while it's typed in; and the @
// list finds by title, not by id.
// Run: node test/ids-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { isUuid, uuidv7 } from "../plugin/shared/ids.ts";
import { check, start, until } from "./harness-chrome.ts";

const t = await start("ids-ui", 5470, 10);
const cookie = t.cookie;
try {
  const make = async (p: string, body: object): Promise<string> => (await t.req("POST", p, { cookie, body })).id;
  const page = await make("/api/pages", { title: "Harbour numbers" });
  const other = await make("/api/notes", { title: "Harbour plan", text: "Boats first." });
  const group = await make("/api/groups", { name: "Harbour crew" });
  check([page, other, group].every(isUuid), "an artifact, a doc and a group each get a unique id", [page, other, group].join(" "));
  const task = await make("/api/tasks", { text: "Paint the pier" });
  const gone = uuidv7();
  const said = `See @${page}, @note:${other}, @group:${group} and @task:${task}, not @${gone}, @note:${gone}, @group:${gone} or @angular/core.`;
  const reads = /See .*Harbour numbers.*,.*Harbour plan.*,.*Harbour crew.* and .*Paint the pier.*, not an artifact, a doc, a group or @angular\/core\./s;
  const doc = await make("/api/notes", { title: "Names", text: said });
  await t.req("POST", `/api/notes/${doc}/comments`, { cookie, body: { text: said } });

  const tab = await t.openTab();
  await tab.go(`#/notes/${doc}`);
  const text = "document.querySelector('#root').innerText.replace(/\\u200b/g, '')";
  const inDoc = "[...document.querySelectorAll('[contenteditable=true]')].map((e) => e.textContent.replace(/\\u200b/g, '')).find((s) => s.startsWith('See '))";
  check(await until(async () => reads.test((await tab.js(inDoc)) || "")), "in a doc, each shows by its title, and one that's gone as what it was", String(await tab.js(inDoc)));
  check(await until(async () => ((await tab.js(text)).match(/not an artifact, a doc, a group or @angular\/core\./g) || []).length >= 1), "and in a comment on the doc", String(await tab.js(text)));
  check(!/[0-9a-f]{8}-[0-9a-f]{4}-7/.test(await tab.js(text)), "with no id to read anywhere on the page", String(await tab.js(text)));
  await tab.shot("ids-doc");

  // Typed in after them: the ids in the doc's text stay.
  await tab.js(`(() => {
    const el = [...document.querySelectorAll('[contenteditable=true]')].find((e) => e.textContent.startsWith('See '));
    el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  })()`);
  await tab.type(" Thanks.");
  const kept = await until(async () => ((x) => (/Thanks\./.test(x) ? x : null))(String((await t.req("GET", `/api/notes/${doc}`, { cookie })).text)));
  check(String(kept || "").includes(`${said} Thanks.`), "typing after them keeps every id in the doc's text", String(kept).slice(0, 600));

  check(!t.errors.length, "no page had an error", t.errors.join("\n"));
} catch (e) {
  check(false, "the test ran to its end", String((e as Error).stack || e));
}
await t.end();
