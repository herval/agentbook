#!/usr/bin/env node
// An artifact on the public site (design/public-site.md; server/public-site.ts, server/api/public-site.ts), against a
// stand-in for the site that takes only what a machine of the relay's signed (fake-site.ts):
//   - while the site doesn't answer, or isn't open, Share says nothing of it and no copy is made;
//   - a public copy: made as a Viewer sees the artifact, with nobody's name, refused when it holds a value from the Vault,
//     sent only on Publish, kept at its version, on the profile or off it, and gone with its link;
//   - what's to be sent outlives the site being off and a restart;
//   - a sealed one, for the people on it who are on other agentbooks: made as one is added, never for those there before;
//     made again as the artifact changes, its list alone sent as people change, gone with the last of them; and opened by
//     bob's agentbook while alice's is off;
//   - an agent's ask to publish: a card, whose Publish is the person's alone.
// Two agentbooks. Run: node test/public-site.ts

import { check, get, post, twoContacts, until } from "./harness-contacts.ts";
import type { Who } from "./harness-contacts.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { fakeSite } from "./fake-site.ts";
import { openCopy } from "../plugin/shared/public-site.ts";

const site = await fakeSite();
Object.assign(process.env, { AGENTBOOK_PUBLIC_SITE: site.url, AGENTBOOK_PUBLIC_SITE_ME_MS: "200", AGENTBOOK_PUBLIC_SITE_RETRY_MS: "150", AGENTBOOK_PUBLIC_SITE_SOON_MS: "300", AGENTBOOK_PUBLIC_SITE_ARCHIVED_MS: "700" });
const short = (v: unknown) => (JSON.stringify(v) || "nothing").slice(0, 400);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

await twoContacts("public-site", [6310, 6345], async ({ alice, bob, stop, start, relay }) => {
  site.relay = relay.url;
  const files = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).map(([p, t]) => [p, Buffer.from(t).toString("base64")]));
  const artifact = async (title: string, all: Record<string, string>) => {
    const r = await post(alice, "/api/pages/artifact", { title, files: files(all) });
    if (!r.id) throw new Error(`${title}: ${short(r)}`);
    return r.id as string;
  };
  const row = (id: string, path: string, data: Json, w = alice) => post(w, `/api/pages/${id}/use`, { op: "db.set", args: { path, data } });
  const shareOf = (id: string, kind = "pages", w: Who = alice) => get(w, `/api/site/${kind}/${id}`);
  const act = (id: string, body: Json, kind = "pages", w: Who = alice) => post(w, `/api/site/${kind}/${id}`, body);
  const settled = (id: string, kind = "pages") => until(async () => ((s) => (s.busy ? null : s))(await shareOf(id, kind)));
  const publicOf = () => site.of(alice.acct);
  const sealedOf = () => site.of(alice.acct, true);
  const all = () => stateOf((p) => get(alice, p));
  const mine = async (id: string): Promise<Json> => ((await all()).pages || []).find((p: Json) => p.id === id) || {};
  const share = async (id: string, role = "view", kind = "pages") => {
    const at = kind === "pages" ? `/api/pages/${id}/contributors` : `/api/notes/${id}/people`;
    return post(alice, at, { user: "bob", role });
  };

  // ---------- before the site is there ----------
  const RULES = JSON.stringify({ capabilities: { db: { rules: [{ path: "votes", read: "view", write: "interact" }, { path: "secret", read: "owner", write: "owner" }] }, user: {} } });
  const tide = await artifact("Tide clock", { "index.html": "<!doctype html><title>Tide</title><h1>Tide clock</h1><script>claude.use('db')</script>", "agentbook.json": RULES });
  for (const [path, data] of [["votes/a", { text: "High at 6" }], ["votes/b", { by: "Bob", text: "asked @bob twice" }], ["secret/a", { text: "OWNERSONLYROW" }]] as [string, Json][]) {
    const r = await row(tide, path, data);
    if (r.error || r.value?.error) throw new Error(short(r));
  }
  site.away = true;
  check((await shareOf(tide)).open === false, "while the site doesn't answer, Share has nothing of it");
  site.away = false;
  check((await until(async () => ((s) => (site.asked.length ? s : null))(await shareOf(tide))))?.open === false, `nor while it isn't open to alice (${short(site.asked[0])})`);
  const before = await artifact("Shared before", { "index.html": "<h1>Before</h1>" });
  check((await share(before)).status === 200, "alice shares an artifact with bob before the site is open");
  check((await act(tide, { act: "publish" })).status === 403, "and publishes nothing there");
  await sleep(900);
  check(site.puts().length === 0, "so no copy is made of anything");

  // ---------- a profile first ----------
  site.open = true;
  const none = await until(async () => ((s) => (s.open ? s : null))(await shareOf(tide)));
  check(none?.start === `${site.url}/start?username=alice` && !none.copy, `open, with no profile: where to make one, with her username (${short(none)})`);
  check((await act(tide, { act: "check" })).status === 409, "and nothing is published before that");
  site.profiles[alice.acct] = { name: "Alice", username: "alice" };
  check((await get(alice, `/api/site/pages/${tide}?fresh=1`)).start === null, "back with one, Share knows at once");
  check((await shareOf(tide, "pages", bob)).open === false && (await act(tide, { act: "publish" }, "pages", bob)).status === 404, "an artifact that isn't his has nothing for bob");

  // ---------- the check ----------
  const said = await act(tide, { act: "check" });
  check(said.check?.rows === 2 && said.check.names === 1 && said.check.uploads === 0 && said.check.v === 1, `the check says what's in it: 2 saved rows, 1 name (${short(said)})`);
  check(site.puts().length === 0, "and sends nothing");
  const secret = "sk-test-51H8vault\"value";
  check((await post(alice, "/api/vault", { name: "TIDE_KEY", value: secret })).status === 200, "a key goes into the Vault");
  await row(tide, "votes/c", { text: `the key is ${secret} ok` });
  const held = await act(tide, { act: "check" });
  check(held.status === 409 && /TIDE_KEY/.test(held.error) && !held.error.includes("51H8"), `a copy with its value in it is refused, by the key's name alone (${short(held)})`);
  check((await act(tide, { act: "publish" })).status === 409 && site.puts().length === 0, "and isn't published");
  await post(alice, `/api/pages/${tide}/use`, { op: "db.delete", args: { path: "votes/c" } });

  // ---------- published ----------
  const ok = (await act(tide, { act: "check" })).check;
  const sent = await act(tide, { act: "publish", ...ok, listed: true });
  check(sent.status === 200 && sent.sending === 1, `Publish answers at once (${short(sent)})`);
  const up = await settled(tide);
  const c = publicOf()[0];
  const meta = c?.meta;
  check(publicOf().length === 1 && up?.copy?.url === `${site.url}/s/${c.id}` && up.copy.page === c.page && up.copy.v === 1 && up.link === c.page, `then it's up, on her profile, and that's the link to copy (${short(up)})`);
  check(meta.title === "Tide clock" && meta.kind === "page" && meta.version === 1 && meta.listed === true && /#page\//.test(meta.open || ""), `with its title, type and version, and its link in agentbook (${short(meta)})`);
  const html = c.bytes.toString("utf8");
  check(html.includes("High at 6") && !html.includes("OWNERSONLYROW"), "the copy has the rows a Viewer reads, and not the one only alice does");
  check(!/@bob|"Bob"/.test(html) && !/alice/i.test(html.replace(/[\w+/=]{200,}/g, "")), "and nobody's name");
  check((await mine(tide)).site?.id === c.id && !(await until(async () => ((await get(bob, "/api/people/alice/things")).pages || []).some((p: Json) => p.body?.site), 600)), "her own list says it's public; bob's agentbook hears nothing of it");

  await post(alice, `/api/pages/${tide}/files`, { files: files({ "index.html": "<!doctype html><title>Tide</title><h1>Tide clock two</h1><script>claude.use('db')</script>", "agentbook.json": RULES }) });
  const v2 = await until(async () => ((s) => (s.version === 2 ? s : null))(await shareOf(tide)), 6000);
  await sleep(600);
  check(v2?.copy?.v === 1 && !publicOf()[0].bytes.includes("clock two"), `changed since, the public one stays at version 1 (${short(v2)})`);
  await act(tide, { act: "publish", ...(await act(tide, { act: "check" })).check });
  const v2up = await settled(tide);
  check(v2up?.copy?.v === 2 && v2up.copy.url === up?.copy?.url && publicOf()[0].bytes.includes("clock two") && publicOf()[0].listed, `published again, version 2 is at the same address (${short(v2up)})`);

  const puts = site.puts().length;
  await act(tide, { act: "list", listed: false });
  const off = await settled(tide);
  check(off?.copy?.listed === false && publicOf()[0].listed === false && off.link === off.copy.url && site.puts().length === puts + 1, `off her profile, its link still works, and none of it is sent again (${short(off)})`);

  // It changed since it was checked: Publish says what's in it now, and sends nothing.
  const old = (await act(tide, { act: "check" })).check;
  await row(tide, "votes/d", { text: "one more" });
  const changed = await act(tide, { act: "publish", ...old, mark: "another" });
  check(changed.status === 409 && changed.check?.rows === 3 && /3 saved rows/.test(changed.error), `with more in it than was shown, it isn't sent (${short(changed)})`);

  // ---------- its link off, and the site off ----------
  const id = publicOf()[0].id;
  site.away = true;
  const offNow = await act(tide, { act: "off" });
  check(offNow.status === 200 && offNow.copy?.off === true, "its link is turned off while the site is off");
  const waits = await until(async () => ((s) => (s.why ? s : null))(await shareOf(tide)));
  check(/isn't answering/.test(waits?.why || "") && !!waits?.next && site.copies.has(id), `Share says it's still up, why, and when that's tried next (${short(waits)})`);
  await stop(alice);
  site.away = false;
  await start(alice);
  check(await until(() => !site.copies.has(id)), "it goes once the site is back, across a restart");
  const gone = await settled(tide);
  check(gone?.open && !gone.copy && !(await mine(tide)).site, `and nothing of it is left (${short(gone)})`);
  site.away = true;
  const back = await artifact("While it's off", { "index.html": "<h1>Later</h1>" });
  site.away = false;
  await get(alice, `/api/site/pages/${back}?fresh=1`);
  const later = (await act(back, { act: "check" })).check;
  site.away = true;
  const queued = await act(back, { act: "publish", ...later });
  check(queued.status === 200 || queued.status === 503, `published as the site goes off: ${queued.status}`);
  if (queued.status === 200) {
    await stop(alice);
    await start(alice);
    site.away = false;
    check(await until(() => publicOf().some((x) => x.meta.title === "While it's off")), "a publish that waits goes across a restart too");
  }
  site.away = false;
  await until(async () => (await shareOf(back)).copy);
  await act(back, { act: "off" });
  await until(() => !publicOf().length);
  await act(back, { act: "publish", listed: false });
  const again = await settled(back);
  check(again?.copy && !again.copy.listed && again.copy.page === null && publicOf().length === 1, `on again, it's at a new address, and off the profile when she says so (${short(again?.copy)})`);
  // Deleted on the site: agentbook hears as Share opens.
  site.remove(publicOf()[0].id);
  check((await until(async () => ((s) => (s.copy ? null : s))(await shareOf(back))))?.open, "one she deletes on the site isn't public here either");
  // The site says no: in words, and not over and over.
  site.limits.copies = 0;
  site.refuse = (m, p) => (m === "PUT" && /\/\d+$/.test(p) ? { status: 413, body: { error: "full", says: "full", limit: 200 } } : null);
  await act(back, { act: "publish" });
  const full = await until(async () => ((s) => (s.why ? s : null))(await shareOf(back)));
  check(/200 pages/.test(full?.why || "") && !full?.next, `at her limit there, Share says so (${short(full)})`);
  site.refuse = () => null;
  await act(back, { act: "off" });
  await settled(back);

  // ---------- a doc ----------
  const doc = (await post(alice, "/api/notes", { title: "Loaves", text: "Ask @bob for flour." })).id as string;
  await act(doc, { act: "publish" }, "notes");
  const docUp = await settled(doc, "notes");
  const d = publicOf()[0];
  check(docUp?.copy && d?.meta.kind === "doc" && d.bytes.includes("for flour") && !d.bytes.includes("@bob"), `a doc is published too, with initials for a handle (${short(docUp)})`);
  await post(alice, `/api/notes/${doc}/archive`, { archived: true });
  await sleep(200);
  await post(alice, `/api/notes/${doc}/archive`, { archived: false });
  await sleep(1200);
  check(publicOf().length === 1, "archived and brought back at once, it keeps its address");
  await post(alice, `/api/notes/${doc}/archive`, { archived: true });
  check(await until(() => !publicOf().length), "archived, it's gone from the site");

  // ---------- sealed, for people on other agentbooks ----------
  // Started again twice above, her contacts connection may have found its last one's socket still there: it tries again in
  // a minute.
  check(await until(async () => (await get(alice, "/api/contacts/connection")).connection?.state === "up", 90e3), "(alice's contacts connection is up)");
  check(sealedOf().length === 0, "what was shared before the site was open has no copy");
  const loaf = await artifact("Dough for 4 loaves", { "index.html": "<!doctype html><h1>Dough</h1><p>Four loaves</p>" });
  check((await share(loaf)).status === 200, "alice puts bob on an artifact");
  const s1 = await until(() => sealedOf()[0]);
  const readers = (x: typeof s1) => (x?.meta?.readers || []).map((r) => ("acct" in r ? r.acct : "?")).join();
  check(readers(s1) === bob.acct && s1!.meta.by === "Alice", `a sealed copy is up for him (${short(s1?.meta)})`);
  check(!s1!.bytes.includes("Four loaves") && !JSON.stringify(s1!.meta).includes("Dough"), "the site can't read it, nor its title");
  const link = (await until(async () => ((s) => (s.link ? s : null))(await shareOf(loaf))))?.link as string;
  const [at, key] = link.split("#");
  const opened = openCopy(key, s1!.id, s1!.rev, s1!.bytes);
  check(at === `${site.url}/s/${s1!.id}` && opened?.says.title === "Dough for 4 loaves" && opened.html.includes("Four loaves"), `Copy link gives its link, whose # opens it (${short(opened?.says)})`);
  // He says yes: the same list, so nothing new is sent for that.
  const spaces = `/api/people/alice/spaces/page/${loaf}`;
  await until(async () => ((await get(bob, "/api/people/alice/spaces")).spaces || []).some((x: Json) => x.space === `page:${loaf}`));
  check((await post(bob, spaces, { yes: true })).status === 200, "bob says yes");
  await post(alice, `/api/pages/${loaf}/files`, { files: files({ "index.html": "<!doctype html><h1>Dough</h1><p>Five loaves</p>" }) });
  const s2 = await until(() => sealedOf().find((x) => openCopy(key, x.id, x.rev, x.bytes)?.html.includes("Five loaves")));
  check(s2 && s2.id === s1!.id && s2.rev > s1!.rev, `it changes, and so does the copy, with the same address and key (rev ${s1!.rev} to ${s2?.rev})`);
  const rec = await until(async () => ((t) => (t?.body?.copy ? t : null))((await get(bob, `/api/people/alice/things/${loaf}`)).thing));
  check(rec?.body.copy.id === s1!.id && rec.body.copy.key === key, `bob's agentbook has where the copy is and what opens it, from alice's (${short(rec?.body?.copy && Object.keys(rec.body.copy))})`);
  const told = JSON.stringify(await get(bob, `/api/people/alice/things/${tide}`));
  check(!told.includes('"key"'), "and none of an artifact he isn't on");

  // ---------- alice's agentbook off ----------
  await stop(alice);
  const from = await until(async () => ((r) => (r.url ? r : null))(await get(bob, `/api/people/alice/things/${loaf}/artifact`)), 60e3);
  check(from?.copy?.at && from.url, `with hers off, bob opens the copy (${short(from)})`);
  const page = from?.url ? await fetch(new URL(from.url, bob.base)) : null;
  const csp = page?.headers.get("content-security-policy") || "";
  check((await page?.text())?.includes("Five loaves") && /sandbox allow-scripts/.test(csp) && /default-src 'none'/.test(csp) && !/allow-same-origin/.test(csp), `as she left it, in a sandbox with no network (${csp.slice(0, 80)})`);
  await start(alice);
  await until(async () => (await get(alice, "/api/contacts/connection")).connection?.state === "up", 30e3);

  // ---------- and taken off ----------
  const wide = await mine(loaf);
  check((wide.contributors || []).some((x: Json) => x.user === "bob"), "bob is on it still");
  const removed = await post(alice, `/api/pages/${loaf}/contributors`, { user: "bob", off: true, remove: true, role: null });
  check(await until(() => !sealedOf().length), `once the last of them is off it, the copy is deleted (${short(removed)})`);
  check((await until(async () => ((s) => (s.link ? null : s))(await shareOf(loaf))))?.open, "and its link isn't given any more");
  const off2 = await artifact("With the site off", { "index.html": "<h1>Off</h1>" });
  site.away = true;
  const t0 = Date.now();
  check((await share(off2)).status === 200 && Date.now() - t0 < 5000, "sharing never waits for the site");
  site.away = false;
  check(site.refused.filter((x) => /unauthorized|mismatch|bad_request/.test(x)).length === 0, `every request was signed and said as the protocol has it (${short(site.refused)})`);

  // ---------- an agent asks ----------
  const cwd = alice.home;
  await post(alice, "/api/hello", { proc: "p-pub", label: "swift", agent: "Claude", session_id: "sess-pub", cwd });
  const agent = (p: string, body: Json) => post({ ...alice, cookie: "" }, `/api/procs/p-pub${p}`, body);
  await until(async () => (await shareOf(tide)).open);
  const claude = (await all()).agents.find((a: Json) => a.mine !== false)?.id;
  check((await agent("/publish", { artifact: tide })).status === 404, "an agent that isn't on an artifact can't ask to publish it");
  await post(alice, `/api/pages/${tide}/agents`, { agent: claude, role: "edit" });
  const asked = await agent("/publish", { artifact: tide });
  const q = async () => ((await all()).questions || []).find((x: Json) => x.key === `publish:page:${tide}` && !x.answered) as Json | undefined;
  const card = await until(q);
  check(asked.status === 200 && card?.title === "Publish Tide clock, version 2?" && card.detail === "Every agentbook account can see the page. 3 saved rows, 1 name as initials." && card.options?.[0]?.label === "Publish", `an agent's ask is a card, in the server's words (${short(asked)} ${short(card && [card.title, card.detail])})`);
  await sleep(500);
  check(!publicOf().length, "which publishes nothing by itself");
  check((await agent("/publish", { artifact: "nothing-here" })).status === 404, "one it can't see isn't asked about");
  const fake = await agent("/questions", { kind: "approve", title: "Publish Dough for 4 loaves, version 2?", options: ["Publish", "Not now"], key: `publish:page:${loaf}` });
  await until(async () => ((await all()).questions || []).some((x: Json) => x.id === fake.id));
  await post(alice, `/api/questions/${fake.id}/answer`, { value: "Publish" });
  await sleep(500);
  check(!publicOf().length, "nor does Publish on a question an agent worded itself");
  const pressed = await post(alice, `/api/questions/${card!.id}/answer`, { value: "Publish" });
  check(pressed.status === 200 && (await until(() => publicOf().length === 1)), `the person's own Publish does (${short(pressed)})`);
  check((await agent("/publish", { artifact: tide })).status === 409, "and an ask for what's public already isn't put to them");
});
