// An artifact or a doc of yours on the public site (design/public-site.md): what Share says of it and does there, the
// copies made of it, and a contact's that this page opens while their agentbook is off. What's sent, and when, is
// ../public-site.ts's; each copy is ./alone.ts's one file, made as a Viewer sees the artifact.
//
// - Its public copy, for whoever has the link (and an agentbook account, while the site asks for one): made and looked over as you turn that on (how many saved rows, names and
//   files are in it, and none of your Vault), and sent only once you press Publish. It stays at the version you
//   published. What it is there is on the record itself (`site`), so every page of yours says it.
// - Its sealed copy, for the people you put on it who are on other agentbooks: made as one is added (never for those on
//   it before), a little after each change, and gone once the last is off it or it's archived. Its id and its key go to
//   them with the record (../publish.ts), from your agentbook to theirs.
// - An agent asks (ab_ask, kind "publish"): a card on Needs you, whose Publish is yours alone to press.
//
// Nothing of this shows, and no copy is made, where the site doesn't answer or isn't open to your account; nor on a
// spoke's page, which keeps no Vault to look the copy over with.

import { PUBLIC_SITE, copyLink, isCopyId, isCopyKey, openCopy } from "../../plugin/shared/public-site.ts";
import type { CopyKind } from "../../plugin/shared/public-site.ts";
import type { PublicCheck, PublicShare } from "../../plugin/shared/public-share.ts";
import { asSaid } from "../../plugin/shared/public-share.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import { isItsRows, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import { HOME } from "../../plugin/shared/home.ts";
import { machineLogin } from "../../plugin/shared/machine-login.ts";
import type { Note, Page, PublicCopy, Question } from "../../plugin/shared/types.ts";
import path from "node:path";
import type { User } from "../accounts.ts";
import { ACCOUNT, SERVER_HOME } from "../config.ts";
import { isSpokePage } from "../core/commands.ts";
import { groupWith } from "../core/acting.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Viewer } from "../core/http.ts";
import { linkTo } from "../core/links.ts";
import { pushLive, secrets, vault } from "../core/services.ts";
import { accounts, commit, log, state, storage, store } from "../core/state.ts";
import type { Asker, Reply } from "../core/types.ts";
import { copiesFor } from "../publish.ts";
import { createPublicSite } from "../public-site.ts";
import type { PublishMeta } from "../public-site.ts";
import { SiteTables } from "../storage/public-site.ts";
import type { SealedRow } from "../storage/public-site.ts";
import { artifactAlone, docAlone, forOthers, gridAlone } from "./alone.ts";
import { onRows, rowsRev } from "./app-data.ts";
import { pictureNow } from "./app-pictures.ts";
import { filesAt, isArtifact } from "./artifacts.ts";
import { connection } from "./contacts-connection.ts";
import { noteMay, pageMay } from "../core/may.ts";
import { renewNow } from "./mesh.ts";
import { onSite } from "./site-hooks.ts";
import { pageOwner } from "./pages.ts";
import { feedSoon } from "./people-things.ts";

const SITE = (process.env.AGENTBOOK_PUBLIC_SITE || PUBLIC_SITE).replace(/\/+$/, "");
const now = () => new Date().toISOString();

/* ---------- the artifact, or the doc ---------- */

// Each by its item: "page:<id>" or "note:<id>".
type Thing = { page: Page; note?: undefined } | { note: Note; page?: undefined };
function thingOf(item: string): Thing | null {
  const id = item.slice(5);
  if (item.startsWith("page:")) return Object.hasOwn(state.pages, id) ? { page: state.pages[id] } : null;
  return item.startsWith("note:") && Object.hasOwn(state.notes, id) ? { note: state.notes[id] } : null;
}
const recordOf = (t: Thing): Page | Note => (t.page || t.note) as Page | Note;
const ownerOf = (t: Thing) => (t.page ? pageOwner(t.page) : t.note!.owner);
const kindOf = (t: Thing): CopyKind => (t.page ? typeOfPage(t.page) : "doc");
const linkOf = (t: Thing) => (t.page ? linkTo("page", t.page.id) : linkTo("note", t.note!.id));
const saySite = (item: string, site: PublicCopy | null) => {
  const t = thingOf(item);
  if (t) commit(t.page ? { t: "page.site", pid: t.page.id, site } : { t: "note.site", nid: t.note!.id, site });
};
// Your own, on a page that can publish: this machine's requests are signed for its account, whose person you are.
const mine = (uid: string | undefined, t: Thing | null): t is Thing => !!t && !!uid && !!ACCOUNT && uid === ACCOUNT.person && ownerOf(t) === uid && !isSpokePage();
// A doc and its tabs, which are in its copy.
const tabsOf = (n: Note) => Object.values(state.notes).filter((x) => x.parent === n.id && x.tab != null && !x.archived);

// The file for others, at version `v`, and what's in it; or why there's none.
async function fileOf(t: Thing, v: number, initials: boolean): Promise<{ html: string; rows: number; names: number; uploads: number } | { error: string; status: number }> {
  const out = forOthers(initials);
  const { title, version } = recordOf(t);
  const nobody: Viewer = { user: null };
  let got: Awaited<ReturnType<typeof docAlone>>;
  if (t.page && isArtifact(t.page)) {
    const files = filesAt(t.page, v);
    if (!files) return { error: `Version ${v} of ${title} isn't kept.`, status: 404 };
    got = await artifactAlone(nobody, t.page, v, files, out);
  } else {
    if (v !== version) return { error: `${title} is at version ${version} now.`, status: 409 };
    got = await (t.page ? gridAlone(nobody, t.page, out) : docAlone(nobody, t.note!, out));
  }
  if (typeof got !== "string") return { error: got.error.replace(/^Couldn't download/, "Couldn't copy"), status: got.status };
  // Yours alone, whoever reads what's in it.
  const held = vault.holds(ownerOf(t)!, [got, title]);
  if (held.names.length) return { error: `${title} contains ${held.names.join(" and ")} from your Vault.`, status: 409 };
  if (held.unread.length) return { error: `Couldn't look for ${held.unread.join(" and ")} in ${title}: this machine can't open your Vault's ${held.unread.length === 1 ? "key" : "keys"}.`, status: 409 };
  return { html: got, rows: out.rows, names: out.names.size, uploads: out.uploads };
}

/* ---------- the site ---------- */

const sealedAs = (item: string) => `site:${item}`;
const people = () => connection.people;
const tables = storage.use(SiteTables);
const keep = (item: string, key: string) => (secrets.ready ? secrets.seal(key, sealedAs(item)) : key);
const site = createPublicSite({
  site: SITE,
  tables,
  files: storage.files(path.join(SERVER_HOME, "site-out")),
  login: () => (ACCOUNT ? machineLogin(HOME) : null),
  renew: renewNow,
  meta: { get: (k) => store.tables.meta(k), set: (k, v) => store.tables.setMeta(k, v) },
  log,
  keep,
  open: (item, kept) => (isCopyKey(kept) ? kept : (secrets.open(kept, sealedAs(item)).value ?? null)),
  readers: (item) => {
    const { state: is } = connection.status();
    if (is !== "up") return is === "elsewhere" ? null : "later";
    const t = thingOf(item);
    return !t || recordOf(t).archived || !mine(ACCOUNT?.person, t) ? [] : outsiders(item).map((x) => x.acct);
  },
  about: (item) => {
    const t = thingOf(item);
    const me = accounts.byId(ACCOUNT?.person || "");
    return { kind: t ? kindOf(t) : "page", by: me?.display_name || me?.username || "" };
  },
  madeOf: (item) => {
    const t = thingOf(item);
    if (!t) return "";
    if (t.page) return sha256(JSON.stringify([t.page.version, t.page.title, t.page.rows?.sha, rowsRev(t.page.id), Object.values(t.page.states || {}).map((s) => s.at)]));
    return sha256(JSON.stringify([t.note!, ...tabsOf(t.note!)].map((n) => [n.id, n.version, n.title, n.tab, n.look, Object.values(n.states || {}).map((s) => s.at)])));
  },
  seal: async (item) => {
    const t = thingOf(item);
    if (!t) return { error: "The artifact is gone." };
    const made = await fileOf(t, recordOf(t).version, false);
    return "error" in made ? { error: made.error } : { html: made.html, title: recordOf(t).title, open: linkOf(t) };
  },
  // It's taken as its owner sees the artifact: only one with nothing in it that a Viewer sees otherwise.
  picture: (item, m) => {
    const p = thingOf(item)?.page;
    if (!p || p.version !== m.v || m.names || (!isItsRows(p) && (p.rows || rowsRev(p.id)))) return null;
    return pictureNow(p);
  },
  up: (item, copy, sha, m) => {
    const t = thingOf(item);
    const was = t && recordOf(t).site;
    if (!t) return site.drop(item, copy.id);
    // Turned off while it was on its way: what turned it off comes after this.
    if (m && site.jobs(item).some((j) => j.what === "drop" && j.id === copy.id)) return;
    if (m) saySite(item, { id: copy.id, rev: copy.rev, sha, v: m.v, title: m.title, listed: !!copy.listed, url: copy.url, page: copy.page, at: now() });
    else if (was?.id === copy.id) saySite(item, { ...was, listed: !!copy.listed, url: copy.url, page: copy.page });
    pushLive();
  },
  gone: (item, id) => {
    const t = thingOf(item);
    if (t && recordOf(t).site?.id === id) saySite(item, null);
    pushLive();
  },
  // Its people get its id and its key with the record, or lose them.
  sealed: () => {
    feedSoon();
    pushLive();
  },
});

/* ---------- sealed copies: who and when ---------- */

// The people put on it who are on other agentbooks, asked ones too: their own hub opens it while yours is off.
function outsiders(item: string): { uid: string; acct: string }[] {
  return people()
    .spacePeople({ space: item })
    .flatMap((r) => ((p) => (p ? [{ uid: r.user_id, acct: p.acct }] : []))(people().person(r.user_id)));
}
// Someone was put on one of yours, or taken off. A copy is made for someone new, once the site has said it's open; what
// was shared before there was one stays as it is.
people().onSpace((space, uid, was, is) => {
  if (!/^(page|note):/.test(space) || connection.status().state === "elsewhere") return;
  if (site.sealed(space)) return site.reseal(space, true);
  if (connection.status().state !== "up" || was || !is || !mine(ACCOUNT?.person, thingOf(space))) return;
  void (async () => {
    if (site.known()?.open || (await site.me())?.open) site.reseal(space, true);
  })();
});
const ARCHIVED_MS = Number(process.env.AGENTBOOK_PUBLIC_SITE_ARCHIVED_MS || 60e3);
// It changed: its sealed copy is made again soon, when there is one. A doc's tabs are in the doc's.
const changed = (item: string, soon = false) => {
  if (site.sealed(item)) site.reseal(item, soon);
};
store.onChange((op) => {
  if ("pid" in op && op.pid && op.t.startsWith("page.") && op.t !== "page.site") changed(`page:${op.pid}`, op.t === "page.archive" || op.t === "page.contributor");
  if ((op.t === "routine.run" || op.t === "routine.result") && op.write?.pid) changed(`page:${op.write.pid}`);
  if ("nid" in op && op.nid && op.t.startsWith("note.") && op.t !== "note.site") {
    changed(`note:${op.nid}`, op.t === "note.archive" || op.t === "note.person");
    const up = state.notes[op.nid]?.parent;
    if (up) changed(`note:${up}`);
  }
  if (op.t === "record.put") changed(`${op.kind === "notes" ? "note" : "page"}:${op.id}`);
  // Archived, which is as gone as one gets here: the people on it lose it, and so does everyone else, a minute later
  // (an Undo in between keeps its address). Back from there with people still on it: a new sealed copy.
  if (op.t !== "page.archive" && op.t !== "note.archive") return;
  const item = op.t === "page.archive" ? `page:${op.pid}` : `note:${op.nid}`;
  const r = thingOf(item);
  if (!r) return;
  const { site: copy, archived } = recordOf(r);
  if (archived) {
    if (copy || site.jobs(item).length) site.drop(item, copy?.id ?? null, ARCHIVED_MS);
    return;
  }
  if (copy && !copy.off) site.undrop(item);
  if (!site.sealed(item) && outsiders(item).length && site.known()?.open) site.reseal(item, true);
});
onRows((page) => changed(`page:${page}`));
// What a contact's record says of it: where the copy is and what opens it, for those it's for (../publish.ts).
copiesFor((item, uid) => {
  const r = site.sealed(item);
  const acct = r?.up ? people().person(uid)?.acct : null;
  const key = acct && site.readersOf(r!).includes(acct) ? site.keyOf(r!) : null;
  return key ? { id: r!.id, key } : null;
});

// Your contacts connection came up here (it's another hub's, or this page just started): each copy is looked at once, as
// who's on it or what it is may have changed.
let wasUp = false;
const watching = setInterval(() => {
  const up = connection.status().state === "up";
  if (up && !wasUp) for (const r of tables.allSealed()) site.reseal(r.item, true);
  wasUp = up;
}, 5000);
watching.unref?.();
// To your other hubs, with the rest of what your contacts connection has (../contacts-copy.ts), and from the one that runs it.
const sealedRows = () => tables.allSealed().flatMap((r) => ((key) => (key ? [{ ...r, key }] : []))(site.keyOf(r)));
function takeSealed(rows: SealedRow[]): void {
  const given = new Set<string>();
  for (const r of rows) {
    if (typeof r.item !== "string" || !/^(page|note):/.test(r.item) || !isCopyId(r.id) || !isCopyKey(r.key) || typeof r.readers !== "string") continue;
    given.add(r.item);
    const had = tables.sealed(r.item);
    if (had?.id === r.id && had.up === r.up && had.readers === r.readers) continue;
    tables.putSealed({ item: r.item, id: r.id, key: keep(r.item, r.key), rev: Number(r.rev) || 0, up: Number(r.up) || 0, sha: r.sha ?? null, made_of: r.made_of ?? null, readers: r.readers, at: r.at ?? null, why: r.why ?? null });
  }
  for (const r of tables.allSealed()) if (!given.has(r.item)) tables.dropSealed(r.item);
}

/* ---------- its public copy ---------- */

// What was looked over last, for Publish to send as it was shown: a few minutes, and only the latest of each.
const READY_MS = 30 * 60e3;
interface Ready extends PublicCheck {
  html: string;
  until: number;
}
const ready = new Map<string, Ready>();
const sayOf = ({ v, mark, rows, names, uploads }: PublicCheck): PublicCheck => ({ v, mark, rows, names, uploads });
async function look(item: string, t: Thing, v: number): Promise<Ready | { error: string; status: number }> {
  for (const [k, r] of ready) if (r.until < Date.now()) ready.delete(k);
  const had = ready.get(item);
  const made = await fileOf(t, v, true);
  if ("error" in made) return ready.delete(item), made;
  const r: Ready = { v, mark: sha256(made.html).slice(0, 16), ...made, until: Date.now() + READY_MS };
  if (had?.mark === r.mark) r.mark = had.mark;
  ready.set(item, r);
  return r;
}
function publish(item: string, t: Thing, r: Ready, listed: boolean): void {
  const { site: was } = recordOf(t);
  const m: PublishMeta = { v: r.v, title: recordOf(t).title, kind: kindOf(t), listed, open: linkOf(t), names: r.names };
  ready.delete(item);
  site.publish(item, r.html, m, was && !was.off ? { id: was.id, rev: was.rev } : null);
}

// What Share shows of it. `fresh`: asked of the site now, as someone comes back from making their profile there.
async function shareOf(item: string, t: Thing, fresh = false): Promise<PublicShare> {
  const me = await site.me(fresh);
  const r = recordOf(t);
  // What its owner did to it on the site: deleted it there, or took it off their profile.
  if (r.site && !r.site.off && me && !site.jobs(item).length) {
    const there = await site.copies();
    const c = there?.get(r.site.id);
    if (there && !c) saySite(item, null);
    else if (c && (c.listed !== r.site.listed || c.page !== r.site.page || c.url !== r.site.url)) saySite(item, { ...r.site, listed: c.listed, page: c.page, url: c.url });
    if (c?.state === "down") return { ...shownOf(item, t, me), why: `${site.host} took ${r.title} down.` };
  }
  return shownOf(item, t, me);
}
function shownOf(item: string, t: Thing, me: Awaited<ReturnType<typeof site.me>>): PublicShare {
  const r = recordOf(t);
  const jobs = site.jobs(item);
  const copy = r.site || null;
  const link = bestLink(item, t);
  if ((!me?.open || r.archived) && !copy && !jobs.length) return { open: false, link };
  const j = jobs.at(-1);
  const m = j?.what === "publish" ? (JSON.parse(j.meta) as PublishMeta) : null;
  const listing = j?.what === "list" ? !!(JSON.parse(j.meta) as { listed?: boolean }).listed : null;
  const off = !!copy?.off || j?.what === "drop";
  const start = me && !me.profile ? `${me.start}${me.start.includes("?") ? "&" : "?"}username=${encodeURIComponent(accounts.byId(ACCOUNT!.person)?.username || "")}` : null;
  const why = j?.why ? (off ? `Couldn't turn the link off: ${j.why}.` : `Couldn't ${m ? "publish" : "update your profile"}: ${j.why}.`) : null;
  return {
    open: true,
    ...(me?.readers === "accounts" ? { accounts: true } : {}),
    link,
    version: r.version,
    start,
    copy: copy ? { v: copy.v, listed: listing ?? copy.listed, url: copy.url, page: copy.page, at: copy.at, off } : null,
    ...(m && !j!.stopped ? { sending: m.v, listed: m.listed } : {}),
    ...(j && !j.stopped ? { busy: true } : {}),
    ...(why ? { why, ...(j!.stopped ? {} : { next: new Date(j!.due).toISOString() }) } : {}),
  };
}
// The address to hand someone: its public one; else its sealed copy's, when everyone on it is one of those that's for;
// else none but its own.
function bestLink(item: string, t: Thing): string | null {
  const c = recordOf(t).site;
  if (c && !c.off) return c.listed && c.page ? c.page : c.url;
  const r = site.sealed(item);
  if (!r?.up || !everyoneAway(item, t)) return null;
  const key = site.keyOf(r);
  return key ? copyLink(SITE, r.id, key) : null;
}
function everyoneAway(item: string, t: Thing): boolean {
  const on = t.page ? (t.page.contributors || []).flatMap((c) => accounts.byUsername(c.user)?.id ?? []) : (t.note!.people || []).map((x) => x.user);
  return on.every((uid) => connection.isRemote(uid)) && !groupWith(t.page ? "page" : "note", recordOf(t).id);
}

const itemOf = (kind: string, id: string) => (kind === "pages" ? `page:${id}` : kind === "notes" ? `note:${id}` : "");
route("GET", "/api/site/:kind/:id", async (req, res, { params, query }) => {
  const item = itemOf(params.kind, params.id);
  const t = thingOf(item);
  if (!mine(req.user?.id, t)) return ok(res, { open: false, link: null } satisfies PublicShare);
  ok(res, await shareOf(item, t, !!query.get("fresh")));
});
type Act = { act?: string; v?: number; mark?: string; rows?: number; names?: number; uploads?: number; listed?: boolean };
route("POST", "/api/site/:kind/:id", async (req, res, { params }) => {
  const item = itemOf(params.kind, params.id);
  const t = thingOf(item);
  if (!mine(req.user?.id, t)) return fail(res, 404, "Only the owner publishes an artifact.");
  const b = await readBody<Act>(req);
  const r = recordOf(t);
  const v = Number(b.v) || r.version;
  if (b.act === "off") {
    site.drop(item, r.site?.id ?? null);
    if (r.site) saySite(item, { ...r.site, off: now() });
    ready.delete(item);
    return ok(res, shownOf(item, t, await site.me()));
  }
  if (b.act === "list") {
    const c = r.site;
    if (!c || c.off) return fail(res, 409, `${r.title} isn't public.`);
    site.list(item, c.id, c.rev, { sha256: c.sha, sealed: false, kind: kindOf(t), title: c.title, version: c.v, listed: !!b.listed, open: linkOf(t) });
    return ok(res, shownOf(item, t, await site.me()));
  }
  if (r.archived) return fail(res, 409, `${r.title} is archived.`);
  // Publishing starts here: the site has to be open, and you have to be someone there.
  const me = await site.me();
  if (!me) return fail(res, 503, `Couldn't publish: ${site.away}.`);
  if (!me.open) return fail(res, 403, `Couldn't publish: ${site.host} isn't open to your account yet.`);
  if (!me.profile) return fail(res, 409, "Set up your public profile first.");
  const had = ready.get(item);
  const shown = had && had.v === v && had.mark === b.mark && had.until > Date.now() ? had : null;
  const got = (b.act === "publish" && shown) || (await look(item, t, v));
  if ("error" in got) return fail(res, got.status, got.error);
  if (b.act === "check") return ok(res, { check: sayOf(got) });
  if (b.act !== "publish") return fail(res, 400, "act is check, publish, list or off.");
  // It's what they were shown, or as much as that.
  if (!shown && [got.rows, got.names, got.uploads].some((n, i) => n !== Number([b.rows, b.names, b.uploads][i] ?? n))) return fail(res, 409, `${r.title} changed: version ${v} has ${asSaid(got)} now.`, { check: sayOf(got) });
  publish(item, t, got, b.listed ?? (r.site && !r.site.off ? r.site.listed : true));
  ok(res, shownOf(item, t, me));
});

/* ---------- an agent asks ---------- */

// What each card asked, by its key: a yes counts only on that, given by the person here (as in ./thread-yes.ts). Kept in
// the store's settings, so a card still works after a restart.
const KEY = "publish:";
const YES = "Publish";
type Asked = PublicCheck & { item: string; user: string; post: string; title: string; detail: string; listed: boolean; at: string };
const ASKED = "public_site_asked";
function asked(): Record<string, Asked> {
  try {
    return JSON.parse(store.tables.meta(ASKED) || "{}");
  } catch {
    return {};
  }
}
function sayAsked(key: string, a: Asked | null): void {
  const cutoff = new Date(Date.now() - 30 * 86400e3).toISOString();
  const all = Object.fromEntries(Object.entries(asked()).filter(([k, x]) => k !== key && x.at > cutoff));
  store.tables.setMeta(ASKED, JSON.stringify(a ? { ...all, [key]: a } : all));
}
// ab_ask, kind "publish": the card its thread's machine puts on Needs you, in these words.
async function askToPublish(o: User, me: Asker, id: string): Promise<Reply> {
  const t = thingOf(`page:${id}`) || thingOf(`note:${id}`);
  if (!t || !(t.page ? pageMay(o, t.page) : noteMay(o, t.note!))) return { error: `No artifact "${id}" that you can see. ab_page_list and ab_note_list list them.`, status: 404 };
  const item = t.page ? `page:${id}` : `note:${id}`;
  const who = o.display_name || o.username;
  if (!mine(o.id, t)) return { error: `Only its owner publishes it, on their hub's page: nothing was asked.`, status: 403 };
  if (!me.post) return { error: "Only a thread asks to publish.", status: 400 };
  const acct = await site.me();
  if (!acct) return { error: `${site.away} now, so nothing was asked. Try again later, or go on without.`, status: 503 };
  if (!acct.open) return { error: `${site.host} isn't open to ${who}'s account yet, so nothing was asked.`, status: 409 };
  if (!acct.profile) return { error: `${who} has no public profile yet, which they make themselves: ask them (ab_move) to press Share on ${linkOf(t)}, then Set up profile.`, status: 409 };
  const r = recordOf(t);
  if (r.site && !r.site.off && r.site.v === r.version) return { error: `Version ${r.version} is public already: ${bestLink(item, t)}`, status: 409 };
  const got = await look(item, t, r.version);
  if ("error" in got) return { error: `It can't be published: ${got.error}`, status: got.status };
  const key = KEY + item;
  const title = `Publish ${r.title.slice(0, 120)}, version ${got.v}?`;
  const inIt = asSaid(got);
  const detail = `${acct.readers === "accounts" ? "Every agentbook account" : "Everyone"} can see the page. ${inIt[0].toUpperCase()}${inIt.slice(1)}.`;
  sayAsked(key, { ...sayOf(got), item, user: o.id, post: me.post, title, detail, listed: r.site && !r.site.off ? r.site.listed : true, at: now() });
  return { ask: { key, title, detail, preview: "", options: [YES, "Not now"] } };
}
// The person answered a question: Publish on one of these publishes what it asked about, at the version it named.
async function publishAnswered(user: string, post: string, q: Question, value: string | null): Promise<{ error: string; status: number } | null> {
  const a = q.key?.startsWith(KEY) ? asked()[q.key] : null;
  // Only the question asked here, word for word: an agent can write one too.
  if (!a || a.user !== user || a.post !== post || q.kind !== "approve" || q.title !== a.title || q.detail !== a.detail || q.preview || q.options[0]?.label !== YES) return null;
  if (value !== YES) return sayAsked(q.key!, null), null;
  const t = thingOf(a.item);
  if (!mine(user, t)) return { error: "Couldn't publish: the artifact is gone.", status: 404 };
  const me = await site.me();
  if (!me) return { error: `Couldn't publish: ${site.away}.`, status: 503 };
  const had = ready.get(a.item);
  const got = had && had.mark === a.mark && had.until > Date.now() ? had : await look(a.item, t, a.v);
  if ("error" in got) return { error: `Couldn't publish: ${got.error}`, status: got.status };
  if (got.rows !== a.rows || got.names !== a.names || got.uploads !== a.uploads) return { error: `${recordOf(t).title} has ${asSaid(got)} now. Publish from Share.`, status: 409 };
  publish(a.item, t, got, a.listed);
  sayAsked(q.key!, null);
  return null;
}

/* ---------- a contact's, while their agentbook is off ---------- */

// Opened lately, by their copies' ids: a sealed copy is fetched again at most once a few minutes.
const KEPT_MS = 5 * 60e3;
const KEPT_BYTES = 150 * 1024 * 1024;
const opened = new Map<string, { until: number; bytes: number; got: { html: string; at: string } | null }>();
// What `copy` (a record of theirs says it) is on the site, opened with its key; null when it isn't there, or the site
// doesn't answer.
async function theirCopy(copy: unknown): Promise<{ html: string; at: string } | null> {
  const c = copy as { id?: unknown; key?: unknown } | null;
  if (!c || !isCopyId(c.id) || !isCopyKey(c.key) || !ACCOUNT) return null;
  for (const [k, x] of opened) if (x.until < Date.now()) opened.delete(k);
  const had = opened.get(c.id);
  if (had) return had.got;
  const r = await site.call("GET", `/v1/copies/${c.id}/bytes`, { ms: 60e3, raw: true }).catch(() => null);
  const o = r?.bytes && r.rev ? openCopy(c.key, c.id, r.rev, r.bytes) : null;
  if (r?.bytes && !o) log("public site: a contact's copy there didn't open with the key they sent");
  const got = o ? { html: o.html, at: String(o.says.at || "") } : null;
  // The site is asked again sooner about one it hadn't.
  opened.set(c.id, { until: Date.now() + (got ? KEPT_MS : 20e3), bytes: r?.bytes?.length || 0, got });
  for (const k of opened.keys()) {
    if ([...opened.values()].reduce((n, x) => n + x.bytes, 0) <= KEPT_BYTES || k === c.id) break;
    opened.delete(k);
  }
  return got;
}

// Someone's account here is deleted with all they had: their copies go too.
function forgetPublic(uid: string): void {
  for (const [kind, all] of [["page", state.pages], ["note", state.notes]] as const)
    for (const id of Object.keys(all)) {
      const item = `${kind}:${id}`;
      const t = thingOf(item)!;
      if (ownerOf(t) !== uid) continue;
      if (recordOf(t).site) site.drop(item, recordOf(t).site!.id);
      if (site.sealed(item)) site.reseal(item, true);
    }
}
Object.assign(onSite, { askToPublish, publishAnswered, forgetPublic, theirCopy, sealedRows, takeSealed } satisfies typeof onSite);
export const startPublicSite = () => site.start();
