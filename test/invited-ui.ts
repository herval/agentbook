#!/usr/bin/env node
// Inviting from the People page, and sharing with someone you invited before they accept (server/api/invited.ts):
//   - Invite on People asks by email or by username, and the page lists who hasn't answered;
//   - Share's Add offers them, on whatever you made: they're pending on it, dimmed, and nothing goes to them;
//   - as they accept, by email on the relay's page or here, it goes out as to any contact: they're asked into a group, a
//     doc or a task, and on a thread at once;
//   - an invite canceled, taken back or declined takes it all with it.
// Three agentbooks and a real browser. Run: node test/invited-ui.ts

import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { check, get, pastSetup, post, textOf, twoContacts, until } from "./harness-contacts.ts";
import type { Json } from "./harness-types.ts";

process.env.AGENTBOOK_INVITES_PULL_MS = "1000";

await twoContacts("invited-ui", [7245, 7285, 7325], async ({ alice, bob, carol, relay }) => {
  if (!carol) return;
  const side = async (w = alice): Promise<Json> => (await get(w, "/api/q/side")).data || {};
  const asked = async (key: string): Promise<Json[]> => (await side()).asked?.[key] || [];
  const invited = async (): Promise<string[]> => ((await side()).invited || []).map((x: Json) => x.user).sort();
  const contacts = async (w: typeof alice): Promise<string[]> => ((await get(w, "/api/contacts")).contacts || []).map((c: Json) => c.user);
  const spaces = async (w: typeof alice): Promise<Json[]> => (await get(w, "/api/people/alice/spaces")).spaces || [];
  const wait = (kind: string, id: string, body: object) => post(alice, `/api/invited/${kind}/${encodeURIComponent(id)}`, body);

  const group = (await post(alice, "/api/groups", { name: "Beta launch", brief: "Ship the beta to ten testers." })).id as string;
  const note = (await post(alice, "/api/notes", { title: "Pricing", text: "Ten a month." })).id as string;
  const task = (await post(alice, "/api/tasks", { text: "Write the release notes" })).id as string;
  const page = (await post(alice, "/api/pages", { title: "Launch plan" })).id as string;
  const talk = (await post(alice, "/api/talks", { text: "Who takes the launch?" })).id as string;
  check(group && note && task && page && talk, "alice has a group, a doc, a task, a page and a thread");
  check((await invited()).length === 0, "and nobody invited");

  // Nobody's contact: bob is invited by email, carol by her username.
  for (const w of [bob, carol]) await post(alice, `/api/people/${w.name}/contact`, { act: "remove" });
  check(await until(async () => !(await contacts(alice)).length && !(await contacts(bob)).length && !(await contacts(carol)).length), "alice has no contacts now");
  check((await wait("group", group, { user: "carol", role: "view" })).status === 404, "someone she didn't invite can't be put on anything");

  const b = hasChrome ? await browserFor("invited-ui", alice.base, alice.cookie) : null;
  if (!b) console.log("SKIP  no Chrome here (set CHROME to its path): the page isn't looked at");
  const tab = b ? await b.openTab(alice.cookie) : null;
  const says = (sel: string, re: RegExp, ms = 10e3) => until(async () => { const t = String(await tab!.js(textOf(sel))); return re.test(t) ? t : null; }, ms);
  const press = (what: string) => until(() => tab!.js(`(() => { const b = ${what}; b?.click(); return !!b; })()`), 6000);
  const named = (scope: string, label: string) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
  const share = `document.querySelector("[data-share]")?.getAttribute("aria-label") || ""`;
  const MENU = ".role-pop";
  try {
    // ---------- Invite, on People ----------
    if (tab) {
      await tab.go("#/people");
      await pastSetup(tab);
      await tab.go("#/people");
      check(await says(".people-shell", /No contacts yet/), `People, with nobody on it (${await tab.js(textOf(".people-shell"))})`);
      await tab.shot("people-empty");
      check(await press(named(".empty-card button", "Invite")), "its empty state has Invite");
      check(await until(() => tab.js("document.activeElement?.matches('.people-add input')")), "which opens the box there, ready to type in");
      await tab.type("bob@example.com");
      await tab.shot("people-invite");
      await tab.key("Enter");
      check(await until(async () => relay.invites().some((i) => i.email === "bob@example.com")), "an address in it: the relay has the invite");
      check(await says(".people-shell", /Invited bob@example\.com just now/), `and the page lists who's invited (${await tab.js(textOf(".people-shell"))})`);
      await tab.shot("people-invited");
    } else await post(alice, "/api/contacts/email-invites", { email: "bob@example.com" });
    await post(alice, "/api/contacts/email-invites", { email: "zoe@example.com" });
    await post(alice, "/api/people/carol/contact", { act: "ask" });
    check((await until(async () => (await invited()).join() === "bob@example.com,carol,zoe@example.com")) === true, `three invited: two by email, one by username (${await invited()})`);
    check(!(await side(bob)).invited?.length, "which bob's page knows nothing of");

    // ---------- Share's Add ----------
    if (tab) {
      await tab.go(`#/groups/${group}/members`);
      await until(() => tab.js("!!document.querySelector('.ctb-add')"));
      await tab.click(".ctb-add");
      check(await says(MENU, /^Invited (?=.*bob@example\.com)(?=.*@carol)(?=.*zoe@example\.com)/), `a group's Add offers those invited (${await tab.js(textOf(MENU))})`);
      await tab.shot("share-add");
      await press(`document.querySelector(".role-pop [data-add='bob@example.com']")`);
      check(await says(MENU, /bob@example\.com .*Viewer.*Editor.*Owner/), `then the roles (${await tab.js(textOf(MENU))})`);
      await press("document.querySelector('.role-pop [data-role=edit]')");
      check(await says(".sharing", /bob@example\.com Pending · invited .* Editor/), `he's pending on it, an Editor (${await tab.js(textOf(".sharing"))})`);
      check(await says("body", /Shared with bob@example\.com once your invite is accepted\./), "and the page says when it's shared");
      await tab.shot("share-pending");
      // Another role, and off, from his row.
      await press(`document.querySelector(".ctb[data-on='bob@example.com'] .role-pick")`);
      await press("document.querySelector('.role-pop [data-role=view]')");
      check(await until(async () => (await asked(`group:${group}`))[0]?.role === "view") && (await says(".sharing", /bob@example\.com Pending · invited .* Viewer/)), "a Viewer instead, from his row");
      await press(`document.querySelector(".ctb[data-on='bob@example.com'] .role-pick")`);
      await press("document.querySelector('.role-pop [data-role=off]')");
      check(await until(async () => !(await asked(`group:${group}`)).length), "and Remove takes him off it");
      check((await invited()).includes("bob@example.com"), "with his invite as it was");
      await says(".toast", /bob@example\.com removed\./);
      await press(named(".toast-act", "Undo"));
      check(await until(async () => (await asked(`group:${group}`))[0]?.role === "view"), "Undo puts him back");
    } else await wait("group", group, { user: "bob@example.com", role: "view" });
    check((await asked(`group:${group}`))[0]?.invited === true, "it's kept as someone invited");

    for (const [kind, id, user, role] of [["note", note, "bob@example.com", "comment"], ["task", task, "carol", "edit"], ["page", page, "carol", "view"], ["thread", talk, "bob@example.com", "comment"], ["thread", talk, "carol", "view"], ["group", group, "zoe@example.com", "edit"]]) {
      const r = await wait(kind, id, { user, role });
      check(r.status === 200 && (await asked(`${kind}:${id}`)).some((x) => x.user === user && x.role === role), `a ${kind} for ${user}, ${role} (${r.status} ${r.error || ""})`);
    }
    check((await wait("task", task, { user: "carol", role: "comment" })).status === 400, "a role a task doesn't have: no");
    check((await wait("group", "no-such", { user: "carol", role: "view" })).status === 404, "nor on something that isn't there");
    check((await post(bob, `/api/invited/group/${group}`, { user: "carol", role: "view" })).status === 404, "nor on something of someone else's");
    if (tab) {
      await tab.go(`#/threads/${talk}`);
      check(await until(async () => /bob@example\.com \(pending\)/.test(String(await tab.js(share))) && /@carol \(pending\)/.test(String(await tab.js(share)))), `a thread's Share says they're pending (${await tab.js(share)})`);
      await tab.go(`#/groups/${group}`);
      check(await says(".gr-side .rail-card", /bob@example\.com Pending/), `and so does the group's Members card (${await tab.js(textOf(".gr-side .rail-card"))})`);
      await tab.shot("group-pending");
    }
    if (tab) {
      // The box for a new thread, before there's one.
      await post(alice, "/api/hello", { proc: "box-1", label: "wren", agent: "Claude", session_id: "h1", cwd: alice.home });
      const inBox = `document.querySelector("[data-launch] [data-share]")?.getAttribute("aria-label") || ""`;
      await tab.go("#/");
      await until(() => tab.js("!!document.querySelector('[data-launch] [data-share]')"));
      await tab.click("[data-launch] [data-share]");
      await tab.click(".sharing .ctb-add");
      await press(`document.querySelector(".role-pop [data-add='bob@example.com']")`);
      await press("document.querySelector('.role-pop [data-role=comment]')");
      check(await says(".sharing", /bob@example\.com Pending · invited .* Commenter/), `the box for a new thread takes someone invited (${await tab.js(textOf(".sharing"))})`);
      check(/^Share: you, bob@example\.com \(pending\)$/.test(String(await tab.js(inBox))), `and says so on Share (${await tab.js(inBox)})`);
    }
    // A thread started for someone invited.
    const second = await post(alice, "/api/talks", { text: "The launch post", people: [{ user: "zoe@example.com", role: "view" }, { user: "carol", role: "comment" }] });
    check(second.status === 200 && (await asked(`thread:${second.id}`)).length === 2, `a thread started with them: both pending (${second.status} ${second.error || ""})`);
    check(!(await spaces(bob)).length && !(await spaces(carol)).length, "and nothing has gone to bob or carol");

    // ---------- they accept ----------
    check((await until(async () => ((await get(carol, "/api/contacts")).asks || []).some((a: Json) => a.user === "alice"))) === true, "carol has alice's ask");
    await post(carol, "/api/people/alice/contact", { act: "yes" });
    const onThread = async (id: string, user: string) => ((await get(alice, `/api/q/thread/${id}?n=1`)).records?.[`thread:${id}`]?.people || []).find((x: Json) => x.user === user);
    check((await until(() => onThread(talk, "carol")))?.role === "view" && (await until(() => onThread(second.id, "carol")))?.role === "comment", "carol accepts: she's on both threads at once, each with her role");
    check(await until(async () => { const s = await spaces(carol); return s.some((x) => x.space === `task:${task}` && x.state === "asked") && s.some((x) => x.space === `page:${page}` && x.state === "asked"); }), `and is asked onto the task and the page (${JSON.stringify(await spaces(carol))})`);
    const t = (await asked(`task:${task}`)).find((x) => x.user === "carol");
    check(t && !t.invited && t.role === "edit", `where she's pending as any contact asked is (${JSON.stringify(t)})`);

    relay.acceptInvite("bob@example.com", bob.acct);
    check(await until(async () => (await contacts(alice)).includes("bob"), 30e3), "bob accepts his email's invite, on the relay's page");
    check((await until(() => onThread(talk, "bob")))?.role === "comment", "he's on the thread, under his username");
    check(await until(async () => { const s = await spaces(bob); return s.some((x) => x.space === `group:${group}` && x.state === "asked") && s.some((x) => x.space === `note:${note}` && x.state === "asked"); }), `and is asked into the group and the doc (${JSON.stringify(await spaces(bob))})`);
    check(!(await asked(`group:${group}`)).some((x) => x.user === "bob@example.com") && (await asked(`group:${group}`)).some((x) => x.user === "bob" && x.role === "view"), `his address is nowhere on it any more (${JSON.stringify(await asked(`group:${group}`))})`);
    await post(bob, `/api/people/alice/spaces/group/${group}`, { yes: true });
    check(await until(async () => ((await get(alice, `/api/groups/${group}`)).members || []).some((m: Json) => m.user === "bob" && m.role === "view")), "he says yes: a member, a Viewer");
    if (tab) {
      await tab.go("#/people");
      check(await says(".people-shell", /Invited zoe@example\.com/), `People lists zoe alone as invited (${await tab.js(textOf(".people-shell"))})`);
      check(!/bob@example|Invited.*carol/i.test(String(await tab.js(textOf(".people-shell")))), "not those who accepted");
      check(await press(`document.querySelector(".people-invite")`), "with contacts too, Invite is on its head");
      await until(() => tab.js("!!document.querySelector('.people-add input')"));
      await tab.shot("people-contacts");
      const phone = await b!.openTab(alice.cookie, 390, 844);
      await phone.go("#/people");
      await until(() => phone.js("!!document.querySelector('.people-invite')"));
      check(await phone.js("(() => { const [h, b] = ['.people-head h1', '.people-invite'].map((x) => document.querySelector(x).getBoundingClientRect()); return b.right <= innerWidth && b.top < h.bottom && b.bottom > h.top; })()"), "on a phone too, beside the heading");
      await phone.click(".people-invite");
      await until(() => phone.js("!!document.querySelector('.people-add input')"));
      check(await phone.js("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.people-add input')].every((i) => i.getBoundingClientRect().width > 250)"), "where the box to type in has the whole width");
      await phone.shot("people-phone");
    }

    // ---------- an invite that's over ----------
    const zoe = ((await get(alice, "/api/contacts")).emails || []).find((e: Json) => e.email === "zoe@example.com");
    await post(alice, `/api/contacts/email-invites/${zoe?.code}/cancel`, {});
    check(!(await asked(`group:${group}`)).some((x) => x.user === "zoe@example.com") && !(await asked(`thread:${second.id}`)).length, "zoe's invite canceled: she's pending nowhere");
    await post(alice, "/api/contacts/email-invites", { email: "zoe@example.com" });
    check(!(await asked(`group:${group}`)).some((x) => x.user === "zoe@example.com"), "nor once she's invited again");

    // One that ran out, as the 30 days pass.
    await wait("group", group, { user: "zoe@example.com", role: "edit" });
    const db = new DatabaseSync(path.join(alice.home, "storage.db"));
    db.prepare("update email_invites set expires = ? where email = ?").run("2026-01-01T00:00:00.000Z", "zoe@example.com");
    db.close();
    check(!(await asked(`group:${group}`)).some((x) => x.user === "zoe@example.com") && !(await invited()).includes("zoe@example.com") && (await wait("group", group, { user: "zoe@example.com", role: "edit" })).status === 404, "zoe's invite ran out: she's pending nowhere, and can't be put on anything");
    await post(alice, "/api/contacts/email-invites", { email: "zoe@example.com" });
    check((await invited()).includes("zoe@example.com") && !(await asked(`group:${group}`)).some((x) => x.user === "zoe@example.com"), "invited again, she starts with nothing");

    await post(alice, "/api/people/carol/contact", { act: "remove" });
    await until(async () => !(await contacts(carol)).includes("alice"));
    for (const [how, over] of [["taken back", () => post(alice, "/api/people/carol/contact", { act: "take_back" })], ["declined", () => post(carol, "/api/people/alice/contact", { act: "no" })]] as const) {
      await post(alice, "/api/people/carol/contact", { act: "ask" });
      await until(async () => ((await get(carol, "/api/contacts")).asks || []).some((a: Json) => a.user === "alice"));
      const r = await wait("note", note, { user: "carol", role: "view" });
      check(r.status === 200 && (await asked(`note:${note}`)).some((x) => x.user === "carol"), `carol, invited again, waits for the doc (${r.status} ${r.error || ""})`);
      await over();
      check(await until(async () => !(await asked(`note:${note}`)).some((x) => x.user === "carol")), `${how}: she's off it`);
      await post(alice, "/api/people/carol/contact", { act: "ask" });
      check(!(await asked(`note:${note}`)).some((x) => x.user === "carol"), "and stays off it when she's asked again");
      await post(alice, "/api/people/carol/contact", { act: "take_back" });
    }
    if (b) check(!b.errors.length, `no errors in the page (${b.errors.slice(0, 2).join(" | ")})`);
  } finally {
    await b?.close();
  }
});
