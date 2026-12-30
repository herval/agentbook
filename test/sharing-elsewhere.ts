#!/usr/bin/env node
// What someone on another agentbook gets of yours, and what your list of what they see says, at its edges:
//   - in a group of yours: its artifacts, its docs with those inside them, and its tasks, to view; each on the list and in
//     the line on Needs you, and gone from their page once it's out of the group;
//   - on a doc: the docs inside it, with the same role;
//   - a task they're on, and a page, takes no thread in Full access, whichever comes first;
//   - on a page that doesn't run your contacts connection, saying yes or no, leaving, taking an invite back and sharing
//     anything with them say so and change nothing;
//   - once you're not contacts, neither has an invite of the other's to answer.
// Two agentbooks. Run: node test/sharing-elsewhere.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { check, get, pastSetup, post, textOf, twoContacts, until } from "./harness-contacts.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const PLUGIN = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "plugin");
const short = (v: unknown) => (JSON.stringify(v) || "nothing").slice(0, 300);

await twoContacts("sharing-elsewhere", [7420, 7460], async ({ alice, bob, stop, start }) => {
  const make = async (w: typeof alice, p: string, body: Json) => (await post(w, p, body)).id as string;
  const asks = async (w: typeof alice, from: string): Promise<Json[]> => (await get(w, `/api/people/${from}/spaces`)).spaces || [];
  const asked = (w: typeof alice, from: string, space: string) => until(async () => (await asks(w, from)).find((x) => x.space === space && x.state === "asked"));
  const says = (w: typeof alice, from: string, space: string, yes: boolean) => post(w, `/api/people/${from}/spaces/${space.replace(":", "/")}`, { yes });
  const has = async (id: string): Promise<Json | undefined> => {
    const t = await get(bob, "/api/people/alice/things");
    return [...(t.pages || []), ...(t.notes || []), ...(t.tasks || []), ...(t.groups || [])].find((x) => x.id === id);
  };
  const sees = () => get(alice, "/api/people/bob/sees");
  const lines = async (): Promise<Json[]> => ((await get(alice, "/api/q/side")).data?.added || []).filter((x: Json) => x.kind === "sees");

  // ---------- what's in a group ----------
  const group = await make(alice, "/api/groups", { name: "Beta launch", brief: "Ship the beta." });
  const page = await make(alice, "/api/pages", { title: "Launch numbers" });
  const doc = await make(alice, "/api/notes", { title: "Launch plan", text: "Ten testers." });
  const inner = await make(alice, "/api/notes", { title: "Launch dates", text: "Monday.", parent: doc });
  const task = await make(alice, "/api/tasks", { text: "Write to the testers", note: "By email.", group });
  for (const [kind, id] of [["page", page], ["note", doc]]) await post(alice, `/api/groups/${group}/items`, { kind, id });
  const alone = await make(alice, "/api/notes", { title: "Salaries", text: "Mine alone." });
  await post(alice, `/api/groups/${group}/members`, { user: "bob", role: "view" });
  await asked(bob, "alice", `group:${group}`);
  check(!(await has(doc)) && !(await has(task)), "asked into a group, bob has nothing of what's in the group");
  await says(bob, "alice", `group:${group}`, true);
  const got = await until(async () => {
    const all = await Promise.all([page, doc, inner, task].map(has));
    return all.every(Boolean) ? (all as Json[]) : null;
  });
  check(got, `in, he has the artifact, the doc, the doc inside that one and the task (${short(await Promise.all([page, doc, inner, task].map(async (id) => !!(await has(id)))))})`);
  check(got?.[1].body.text === "Ten testers." && got[1].body.role === "view" && got[2].body.role === "view", `the docs to view (${short(got?.[1].body)})`);
  check(got?.[3].body.title === "Write to the testers" && got[3].body.note === "By email." && !got[3].body.role, `and the task, which he isn't on (${short(got?.[3].body)})`);
  check(!(await has(alone)), "and no doc of alice's outside the group");
  const no = await post(bob, `/api/people/alice/spaces/note/${doc}/propose`, { what: "comment", body: { text: "Twelve?" } });
  check(no.status === 403 && /Viewer/.test(no.error || ""), `a comment of his isn't sent: he views the doc (${no.status} ${no.error})`);
  const on = (await sees()).on?.find((x: Json) => x.id === group);
  check(on?.inside?.map((x: Json) => `${x.kind} ${x.title}`).sort().join() === "note Launch dates,note Launch plan,page Launch numbers,task Write to the testers", `alice's list of what bob sees has all four under the group (${short(on)})`);
  check(JSON.stringify((await sees()).counts) === JSON.stringify({ artifacts: 3, groups: 1, tasks: 1 }), `and counts them (${short((await sees()).counts)})`);
  const line = await until(async () => (await lines()).find((x) => x.title === "Beta launch, 1 artifact, 2 docs and 1 task"));
  check(line?.text === "Now visible to @bob" && line.items?.length === 4, `and one line on her Needs you says so (${short((await lines()).map((x) => [x.title, x.text]))})`);
  await post(alice, `/api/groups/${group}/items`, { kind: "note", id: doc, remove: true });
  check(await until(async () => !(await has(doc)) && !(await has(inner)) && !!(await has(page))), "the doc out of the group: bob's copies of both docs go, and the rest stays");

  // ---------- a doc inside a doc ----------
  await post(alice, `/api/notes/${doc}/people`, { user: "bob", role: "comment" });
  await asked(bob, "alice", `note:${doc}`);
  await says(bob, "alice", `note:${doc}`, true);
  const his = await until(async () => (await has(inner)) && (await has(inner))!.body);
  check(his?.role === "comment" && his.people?.some((p: Json) => p.you), `on a doc to comment, bob has the one inside it, on the same terms (${short(his)})`);
  const sent = await post(bob, `/api/people/alice/spaces/note/${inner}/propose`, { what: "comment", body: { text: "Tuesday is a holiday." } });
  check(sent.sent === true && (await until(async () => JSON.stringify((await get(alice, `/api/notes/${inner}`)).comments || (await get(alice, `/api/notes/${inner}`)).note?.comments || "").includes("Tuesday is a holiday."))), `and his comment there is on alice's page (${short(sent)})`);
  const docOn = (await sees()).on?.find((x: Json) => x.id === doc);
  check(docOn?.role === "comment" && docOn.inside?.map((x: Json) => x.id).join() === inner, `on her list, under the doc he's on (${short(docOn)})`);

  // On the page: alice's list opens each where it is, and bob's has her docs, with Leave on the one he's on himself.
  if (hasChrome) {
    const [hers, bobs] = [await browserFor("sharing-elsewhere", alice.base, alice.cookie), await browserFor("sharing-elsewhere-bob", bob.base, bob.cookie)];
    try {
      const tab = await hers.openTab(alice.cookie);
      await tab.go("#/");
      await pastSetup(tab);
      await tab.go("#/people/bob/sees");
      const rows = (sel: string) => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((a) => [a.querySelector("b").textContent, ...[...a.querySelectorAll(".chip")].map((c) => c.textContent), a.getAttribute("href")].join(" ")).sort()`;
      const inGroup = await until(async () => { const r = (await tab.js(rows(`[data-sees="group:${group}"] a.act-row`))) as string[]; return r.length === 2 ? r : null; });
      check(inGroup?.join("|") === `Launch numbers New #/pages/${page}|Write to the testers New #/tasks/${task}`, `on her page the group has the artifact and the task, each a link to where it is (${short(inGroup)})`);
      check(((await tab.js(rows(`[data-sees="note:${doc}"] a.act-row`))) as string[]).join() === `Launch dates New #/notes/${inner}`, "and the doc has the one inside it");
      await tab.shot("sharing-elsewhere-sees");
      const his = await bobs.openTab(bob.cookie);
      await his.go("#/");
      await pastSetup(his);
      await his.go("#/people/alice/pages");
      const listed = await until(async () => { const r = (await his.js(rows(".act-list a.act-row"))) as string[]; return r.length === 3 ? r : null; });
      check(listed?.join("|") === [["Launch dates", inner], ["Launch numbers", page], ["Launch plan", doc]].map(([t, id]) => `${t} #/people/alice/things/${id}`).join("|"), `on bob's, her profile lists the artifact and both docs (${short(listed)})`);
      await his.shot("sharing-elsewhere-docs");
      const leave = `[...document.querySelectorAll(".their-share button")].some((b) => b.textContent.trim() === "Leave")`;
      await his.go(`#/people/alice/things/${doc}`);
      check(await until(() => his.js(leave)), "he can leave the doc he's on");
      await his.go(`#/people/alice/things/${inner}`);
      await until(async () => /Launch dates/.test(String(await his.js(textOf(".their-note")))));
      await new Promise((r) => setTimeout(r, 1000));
      check(!(await his.js(leave)) && /Viewer|Commenter/.test(String(await his.js(textOf(".their-note")))), `and has no Leave on the one inside it (${await his.js(textOf(".their-note"))})`);
      // A task of hers he's an Owner of: Delete takes it from everyone, with no Undo here, so it asks first.
      const badges = await make(alice, "/api/tasks", { text: "Order the badges" });
      await post(alice, `/api/tasks/${badges}/people`, { user: "bob", role: "own" });
      await asked(bob, "alice", `task:${badges}`);
      await says(bob, "alice", `task:${badges}`, true);
      const hersNow = async () => !!((await stateOf((p) => get(alice, p))).tasks || []).find((x: Json) => x.id === badges);
      const del = (press: boolean) => his.js(`(() => { const b = [...document.querySelectorAll(".their-share button")].find((x) => x.textContent.trim().startsWith("Delete")); ${press ? "b?.click();" : ""} return b?.textContent.trim() || ""; })()`);
      await until(() => has(badges));
      await his.go(`#/people/alice/things/${badges}`);
      check((await until(() => del(true))) === "Delete" && (await until(async () => (await del(false)) === "Delete for everyone?")) && (await hersNow()), `deleting a task of hers he's an Owner of asks first (${await del(false)})`);
      await his.shot("sharing-elsewhere-delete");
      await del(true);
      check(await until(async () => !(await hersNow())), "and pressed again, it's gone from her page");
      check(!hers.errors.length && !bobs.errors.length, `no errors on either page (${[...hers.errors, ...bobs.errors].slice(0, 2).join(" | ")})`);
    } finally {
      await Promise.all([hers.close(), bobs.close()]);
    }
  } else console.log("SKIP  no Chrome here (set CHROME to its path)");

  // ---------- Full access ----------
  // Two threads of alice's agent's: one in Full access, one that asks.
  const project = path.join(alice.home, "project");
  fs.mkdirSync(project);
  for (const [session, pid, mode] of [["runs-free", "990001", "bypassPermissions"], ["asks-first", "990002", "default"]]) {
    const transcript = path.join(alice.home, `${session}.jsonl`);
    const prompt = `The ${session} thread`;
    fs.writeFileSync(transcript, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), permissionMode: mode, message: { role: "user", content: prompt } })}\n`);
    const env = { ...alice.env, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_PID: pid, AGENTBOOK_LABEL: "wren" };
    for (const [event, more] of [["SessionStart", { source: "startup" }], ["UserPromptSubmit", { prompt }], ["Stop", { last_assistant_message: "Done." }]] as [string, Json][])
      spawnSync(process.execPath, [path.join(PLUGIN, "hooks", "hook.ts"), event], { input: JSON.stringify({ session_id: session, cwd: project, transcript_path: transcript, ...more }), env, encoding: "utf8", timeout: 30e3 });
  }
  const threadOf = (session: string) => until(async () => ((await stateOf((p) => get(alice, p))).sessions || []).find((s: Json) => s.id === session || s.session_id === session));
  const [free, asking] = [await threadOf("runs-free"), await threadOf("asks-first")];
  check(free?.mode === "full" && asking && asking.mode !== "full", `alice has a thread in Full access and one that asks (${free?.mode}, ${asking?.mode})`);
  const work = await make(alice, "/api/tasks", { text: "Fix the importer" });
  await post(alice, `/api/tasks/${work}/link`, { post: free?.id });
  const kept = await post(alice, `/api/tasks/${work}/people`, { user: "bob", role: "edit" });
  check(kept.status === 409 && /on the task runs in Full access/.test(kept.error || "") && !(await asks(bob, "alice")).some((x) => x.space === `task:${work}`), `bob can't be asked onto a task with a thread in Full access on it (${kept.status} ${kept.error})`);
  await post(alice, `/api/tasks/${work}/link`, { post: free?.id, linked: false });
  await post(alice, `/api/tasks/${work}/link`, { post: asking?.id });
  await post(alice, `/api/tasks/${work}/people`, { user: "bob", role: "edit" });
  check(await asked(bob, "alice", `task:${work}`), "without the thread, he is");
  const linked = await post(alice, `/api/tasks/${work}/link`, { post: free?.id });
  check(linked.status === 403 && /@bob on another agentbook is on the task "Fix the importer"/.test(linked.error || ""), `and the thread can't be put back on (${linked.status} ${linked.error})`);
  const turned = await post(alice, `/api/sessions/${encodeURIComponent(asking?.id)}/mode`, { mode: "full" });
  check(turned.status === 403 && /on the task "Fix the importer"/.test(turned.error || ""), `nor the one that's on it go to Full access (${turned.status} ${turned.error})`);
  const began = await post(alice, "/api/launch", { agent: asking?.agent, prompt: "Fix the import", mode: "full", on_task: work });
  check(began.status === 403 && /on the task "Fix the importer"/.test(began.error || ""), `nor one start there in Full access (${began.status} ${began.error})`);
  await post(alice, `/api/pages/${page}/contributors`, { user: "bob", role: "edit" });
  const paged = await post(alice, `/api/pages/${page}/threads`, { post: free?.id });
  check(paged.status === 403 && /on the dashboard "Launch numbers"/.test(paged.error || ""), `nor the thread in Full access go on a dashboard he's asked onto (${paged.status} ${paged.error})`);
  // Someone alice invited who hasn't accepted (server/api/invited.ts) is held to the same.
  await post(alice, "/api/contacts/email-invites", { email: "ivy@example.com" });
  const later = await make(alice, "/api/tasks", { text: "Fix the exporter" });
  await post(alice, `/api/tasks/${later}/link`, { post: free?.id });
  const waits = (role: string) => post(alice, `/api/invited/task/${later}`, { user: "ivy@example.com", role });
  const early = await waits("edit");
  check(early.status === 409 && /on the task runs in Full access/.test(early.error || ""), `someone only invited can't wait for a task with a thread in Full access on it (${early.status} ${early.error})`);
  await post(alice, `/api/tasks/${later}/link`, { post: free?.id, linked: false });
  check((await waits("edit")).status === 200, "without the thread, they can");
  const back = await post(alice, `/api/tasks/${later}/link`, { post: free?.id });
  check(back.status === 403 && /ivy@example\.com on another agentbook is on the task "Fix the exporter"/.test(back.error || ""), `and the thread can't be put on while they wait (${back.status} ${back.error})`);

  // ---------- on a page without the connection ----------
  await asked(bob, "alice", `page:${page}`);
  const elsewhere = async (w: typeof alice, on: boolean) => {
    await stop(w);
    w.env.AGENTBOOK_CONTACTS = on ? "1" : "0";
    await start(w);
    await until(async () => ((await get(w, "/api/contacts/connection")).connection?.state === "up") === on, 25e3);
  };
  const before = JSON.stringify((await asks(bob, "alice")).map((x) => [x.space, x.state]).sort());
  await elsewhere(bob, false);
  const refused = [await says(bob, "alice", `page:${page}`, true), await says(bob, "alice", `task:${work}`, false), await post(bob, `/api/people/alice/spaces/group/${group}/leave`, {})];
  check(refused.every((r) => r.status === 409 && /contacts connection/.test(r.error || "")), `where bob's contacts connection doesn't run, yes, no and Leave say so (${short(refused)})`);
  check(JSON.stringify((await asks(bob, "alice")).map((x) => [x.space, x.state]).sort()) === before, "and change nothing");
  await elsewhere(bob, true);
  await elsewhere(alice, false);
  const talk = await post(alice, "/api/talks", { text: "Notes to self" });
  const tid = talk.id || talk.post;
  const mine = await make(alice, "/api/pages", { title: "Later" });
  const agent = asking?.agent as string;
  const cant = [
    await post(alice, `/api/pages/${page}/contributors`, { user: "bob", remove: true }),
    await post(alice, `/api/spaces/task/${work}/elsewhere/bob/take-back`, {}),
    await post(alice, `/api/threads/${encodeURIComponent(tid)}/people`, { user: "bob", role: "view" }),
    await post(alice, `/api/agents/${encodeURIComponent(agent)}/people`, { user: "bob", role: "view" }),
    await post(alice, `/api/pages/${mine}/contributors`, { user: "bob", role: "view" }),
    await post(alice, "/api/talks", { text: "With bob", people: [{ user: "bob", role: "view" }] }),
  ];
  check(cant.every((r) => r.status === 409 && /contacts connection/.test(r.error || "")), `where alice's doesn't, neither does taking an invite back, or sharing a thread, an agent, an artifact or a new thread with bob (${short(cant.map((r) => [r.status, r.error]))})`);
  const state = await sees();
  check(!state.threads?.length && !state.agents?.length && ((await get(alice, `/api/spaces/task/${work}/elsewhere`)).people || []).length === 1, `and bob is where he was: on no thread, still asked onto the task (${short(state.counts)})`);
  await elsewhere(alice, true);

  // ---------- not contacts any more ----------
  const theirs = await make(bob, "/api/pages", { title: "Bob's boats" });
  await post(bob, `/api/pages/${theirs}/contributors`, { user: "alice", role: "view" });
  check(await asked(alice, "bob", `page:${theirs}`), "bob asks alice onto a page of his");
  check((await asks(bob, "alice")).filter((x) => x.state === "asked").length === 2, "and has two invites of hers");
  await post(alice, "/api/people/bob/contact", { act: "remove" });
  check(!(await asks(alice, "bob")).length && !((await get(alice, `/api/spaces/page/${page}/elsewhere`)).people || []).length, "alice removes bob: his invite is gone, and he's asked onto nothing of hers");
  check(await until(async () => !(await asks(bob, "alice")).length), `and on his page nothing of hers is left to answer (${short(await asks(bob, "alice"))})`);
  const late = await says(bob, "alice", `page:${page}`, true);
  check(late.status === 404 && !JSON.stringify((await get(alice, `/api/pages/${page}/contributors`)) || "").includes('"bob"'), `a yes of his now goes nowhere (${late.status} ${late.error})`);
  check(await until(async () => !(await has(group)) && !(await has(doc))), "and his copies of what he was on are gone");
});
