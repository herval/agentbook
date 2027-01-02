// What you set on a thread or an agent travels to your other machines' pages (plugin/shared/marks.ts): archived,
// hidden and dismissed from Needs you on a thread; hidden, its name, its picture and its bio on an agent, and which of
// its scheduler's jobs post to the feed. Each page
// keeps those on its copy of the machine's store, which nothing sends on, so without this a thread archived on one page
// stayed in the feed of every other, and an agent's picture showed only on the page it was set on.
//
// - Set here by hand (markAll, core/refs.ts): kept as a mark (mark.set), which records.ts sends to the pages it sends
//   that machine's records to. Only once you've signed which machines are hubs, as every record.
// - Set on another page: records.ts takes it (by when each mark was set), and it's set here (apply), on the thread or
//   agent of that machine by its id there. A thread written in after it was archived there isn't archived here: it came
//   back on that page too (unarchive, reducers/common.ts), or would have, had it heard that message first.
// - Set before marks traveled (`before`): each thread archived or hidden here, and each agent hidden or renamed, that
//   no mark says yet, kept as one now, with when it was set as far as this page knows (an agent's, LONG_AGO).
// - A mark for a thread this page doesn't have yet is set once its machine sends it (hear).
// - A thread's pull requests (api/prs.ts, api/threads.ts): a link this page made (a branch's, or one you linked or
//   unlinked here) as its `pr:` mark, and where one stands as this page read it from GitHub as its `gh:` mark, with
//   when. Another page takes a link it lacks, or unlinked or linked again later, and where one stands when that read
//   is later than its own; the lines a change makes on the thread (merged, checks failing) come with it, as its own
//   read would have made them. So a page without a GitHub connector shows where your pull requests stand, as read by
//   one with it.
// - An agent two of your machines reach (an OpenClaw gateway's), and its threads, have a mark for each machine, and
//   setting one sets it on both: the later of the two counts (latest).
// - A picture goes as its hash: a page that lacks its bytes asks your other pages for them (`pictureFrom`, given by
//   main.ts), and sets it once one has them. An agent's picture is kept in the avatars folder for that (one an agent
//   set itself came as a blob of its machine's).
import { avatarOf, feedMark, ghMark, linkOf, LONG_AGO, markId, prMark, replaces } from "../../plugin/shared/marks.ts";
import { canonical } from "../../plugin/shared/signed.ts";
import { prChanges } from "../integrations/pulls.ts";
import type { Avatar, PostPr, PrCard, ThreadMark } from "../../plugin/shared/types.ts";
import type { PostRef } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { accounts, blobs, commit, log, relay, state } from "../core/state.ts";
import { hasPicture, savePicture } from "../avatars.ts";
import { agentRef, markHere, ownerOf, postRef, sayMarked } from "../core/refs.ts";
import { deviceHere, machineOfDevice } from "../core/machines.ts";
import { flagsSoon } from "./task-ship.ts";

type Marks = ThreadMark["set"];
let listed: () => boolean = () => false;
// Your other pages, asked for a picture's bytes (api/mesh.ts). -> them, or null.
let pictureFrom: (pic: Avatar) => Promise<Buffer | null> = async () => null;

// An agent's picture as it travels (its hash and type), with its bytes kept in the avatars folder, where a page that
// asks for it finds them: one its agent set came as a blob of its machine's.
function travelling(avatar: Avatar | null | undefined): Avatar | null | undefined {
  const v = avatarOf(avatar ?? null);
  if (v?.image && !hasPicture(v) && avatar?.blob) {
    const buf = blobs.read(avatar.blob);
    try {
      if (buf) savePicture(buf);
    } catch {}
  }
  return v;
}

// A thread's pull request on this page's copy of its machine's store, by its link (any case): [its key, it].
function prHere(D: Device, local: string, url: string): [string, PostPr] | [] {
  const prs = D.store.state.sessions[local]?.prs || {};
  const key = Object.keys(prs).find((k) => k.toLowerCase() === String(url).toLowerCase());
  return key ? [key, prs[key]] : [];
}
// Kept as you set it here: archived, hidden or dismissed on a thread (session.flag), hidden or renamed on an agent; a
// thread's pull request linked, unlinked or read from GitHub (session.pr), as it is here now.
function kept(ref: { D: Device; local: string; s?: { archived_at?: string | null; hidden_at?: string | null } }, field: "post" | "agent", op: { t: string; archived?: boolean; hidden?: boolean; dismissed?: string; name?: string; bio?: string; avatar?: Avatar | null; default?: boolean; url?: string; how?: string; off?: boolean; gh?: PrCard | null; job?: string; on?: boolean }) {
  if (!listed()) return;
  const machine = machineOfDevice(ref.D);
  if (!machine || !ref.local) return;
  const now = new Date().toISOString();
  const set: Marks = {};
  if (field === "post" && op.t === "session.flag") {
    if (typeof op.archived === "boolean") set.archived = { v: op.archived, at: (op.archived && ref.s?.archived_at) || now };
    if (typeof op.hidden === "boolean") set.hidden = { v: op.hidden, at: (op.hidden && ref.s?.hidden_at) || now };
    if (typeof op.dismissed === "string") set.dismissed = { v: op.dismissed, at: now };
  }
  if (field === "post" && op.t === "session.pr" && op.url) {
    const [, pr] = prHere(ref.D, ref.local, op.url);
    const link = linkOf(pr);
    if (link && (op.how !== undefined || op.off !== undefined)) set[prMark(link.url)] = { v: link, at: now };
    if (link && op.gh && pr.gh) set[ghMark(link.url)] = { v: pr.gh, at: pr.read || now };
  }
  if (field === "agent" && op.t === "agent.hidden") set.hidden = { v: !!op.hidden, at: now };
  if (field === "agent" && op.t === "agent.rename" && op.name?.trim()) set.name = { v: op.name.trim(), at: now };
  if (field === "agent" && op.t === "agent.job_feed" && op.job) set[feedMark(op.job)] = { v: !!op.on, at: now };
  // Its picture and bio, as you set them here or it did (not the picture its runtime gives it: its machine's own).
  if (field === "agent" && ((op.t === "agent.avatar" && !op.default) || op.t === "agent.profile")) {
    const pic = op.avatar !== undefined ? travelling(op.avatar) : undefined;
    if (pic !== undefined) set.avatar = { v: pic, at: now };
    if (op.t === "agent.profile" && typeof op.bio === "string") set.bio = { v: op.bio, at: now };
  }
  if (Object.keys(set).length) commit({ t: "mark.set", id: markId(field, machine, ref.local), machine, of: field, local: ref.local, set });
}

// A mark for what another of your machines has too (relay.twins), with what that one's mark set later: kept as this
// one's as well, so they say the same, here and on your other pages. Each on its own, they'd set theirs over each
// other's every time either machine says anything.
function latest(mark: ThreadMark, D: Device): ThreadMark {
  const set: Marks = {};
  for (const t of relay.twins(D, mark.local).slice(1)) {
    const machine = machineOfDevice(t.D);
    const theirs = (machine && state.thread_marks?.[markId(mark.of, machine, t.local)]?.set) || {};
    for (const [f, x] of Object.entries(theirs)) if (mark.set[f] && replaces(set[f] || mark.set[f], x)) set[f] = x;
  }
  if (!Object.keys(set).length) return mark;
  commit({ t: "mark.set", id: mark.id, machine: mark.machine, of: mark.of, local: mark.local, set });
  return { ...mark, set: { ...mark.set, ...set } };
}

// A mark set here, on the thread or agent it's for, where this page has it and it isn't so already. -> whether it set
// anything.
export function apply(mark: ThreadMark, D: Device | null = deviceHere(mark.machine)): boolean {
  const id = D && mark.local ? relay.idOf(D, mark.local) : null;
  if (!id) return false;
  mark = latest(mark, D);
  let did = false;
  if (mark.of === "post") {
    const p = postRef(id);
    if (!p) return false;
    const { archived: a, hidden: h, dismissed: n } = mark.set;
    // Archived there, unless you wrote in it since, or a thread pinged it (it came back); brought back there, unless
    // archived here since, or you stopped following it (it stays archived until you follow it again).
    if (a?.v === true && !p.s.archived && ![p.s.wrote, p.s.pinged].some((at) => String(at || "") >= a.at)) {
      accounts.unpinAll(p.id);
      markHere(p, "post", { t: "session.flag", archived: true, when: a.at });
      did = true;
    } else if (a?.v === false && p.s.archived && !p.s.off && !(String(p.s.archived_at || "") > a.at)) {
      markHere(p, "post", { t: "session.flag", archived: false });
      did = true;
    }
    if (did) flagsSoon(ownerOf(p.D)?.id);
    if (typeof h?.v === "boolean" && !!p.s.hidden !== h.v && !(h.v === false && String(p.s.hidden_at || "") > h.at)) {
      markHere(p, "post", { t: "session.flag", hidden: h.v, ...(h.v ? { when: h.at } : {}) });
      did = true;
    }
    if (typeof n?.v === "string" && (p.s.dismissed || "") !== n.v) {
      markHere(p, "post", { t: "session.flag", dismissed: n.v });
      did = true;
    }
    return applyPrs(p, mark.set) || did;
  }
  const a = agentRef(id);
  if (!a) return false;
  const { hidden: h, name: n, bio: b, avatar: p } = mark.set;
  if (typeof h?.v === "boolean" && !!a.a.hidden !== h.v) {
    markHere(a, "agent", { t: "agent.hidden", hidden: h.v });
    did = true;
  }
  if (typeof n?.v === "string" && a.a.name !== n.v) {
    markHere(a, "agent", { t: "agent.rename", name: n.v });
    did = true;
  }
  if (typeof b?.v === "string" && (a.a.bio || "") !== b.v) {
    markHere(a, "agent", { t: "agent.profile", bio: b.v });
    did = true;
  }
  for (const [f, x] of Object.entries(mark.set)) {
    if (!f.startsWith("feed:") || typeof x?.v !== "boolean") continue;
    const job = f.slice(5);
    if (x.v === !a.a.feed_off?.includes(job)) continue;
    markHere(a, "agent", { t: "agent.job_feed", job, on: x.v });
    did = true;
  }
  const pic = p ? avatarOf(p.v) : undefined;
  if (pic !== undefined && canonical(avatarOf(a.a.avatar ?? null) ?? null) !== canonical(pic)) {
    // A picture this page doesn't have yet: set once another page of yours sends its bytes.
    if (pic?.image && !hasPicture(pic)) fetchPicture(pic);
    else {
      markHere(a, "agent", { t: "agent.avatar", avatar: pic });
      did = true;
    }
  }
  return did;
}
// A thread's pull requests as another page has them: a link this page lacks, or one unlinked or linked again there
// (its mark is the latest of every page's, this one's too), and where one stands as read there later than here (a
// card read here before reads were timed counts as read long ago). -> whether it set anything.
function applyPrs(p: PostRef, set: ThreadMark["set"]): boolean {
  let did = false;
  for (const [f, x] of Object.entries(set)) {
    if (!x || !f.startsWith("pr:")) continue;
    const link = linkOf(x.v as PostPr);
    if (!link) continue;
    const [, have] = prHere(p.D, p.local, link.url);
    if (have && !!have.off === !!link.off) continue;
    markHere(p, "post", { t: "session.pr", ...link, off: !!link.off });
    did = true;
  }
  for (const [f, x] of Object.entries(set)) {
    if (!x || !f.startsWith("gh:")) continue;
    const card = x.v as PrCard;
    const [key, have] = prHere(p.D, p.local, f.slice(3));
    // One it doesn't link here: its link came from its machine, or will.
    if (!key || (have.gh && x.at <= (have.read || LONG_AGO)) || canonical(have.gh || null) === canonical(card)) continue;
    markHere(p, "post", { t: "session.pr", url: key, gh: card, read: x.at });
    for (const l of prChanges(have.gh, card)) markHere(p, "post", { t: "session.update", text: l.text, pr: { url: key, number: card.number, kind: l.kind, ...(l.what ? { what: l.what } : {}) } });
    did = true;
  }
  return did;
}
// A picture's bytes, from your other pages: once, at a time, and not again for 10 minutes after none had them. Each
// mark for it is set when they come.
const asking = new Map<string, number>();
function fetchPicture(pic: Avatar): void {
  const at = asking.get(pic.image);
  if (at !== undefined && (at === 0 || Date.now() - at < 10 * 60e3)) return;
  asking.set(pic.image, 0);
  void pictureFrom(pic)
    .then((buf) => {
      const got = buf && savePicture(buf);
      if (got?.image !== pic.image || got.type !== pic.type) throw new Error("none of your other pages has it");
      asking.delete(pic.image);
      const n = Object.values(state.thread_marks || {}).filter((m) => (m.set.avatar?.v as Avatar | null)?.image === pic.image && apply(m)).length;
      if (n) log(`marks: set a picture from your other pages on ${n} agent${n === 1 ? "" : "s"}`);
    })
    .catch((e) => {
      asking.set(pic.image, Date.now());
      log(`marks: couldn't get an agent's picture from your other pages (${e.message}): again later`);
    });
}
// Every mark for `machine`'s threads and agents (all, with none), set where it isn't. -> how many set anything.
function applyAll(machine: string | null = null): number {
  let n = 0;
  // Each machine looked up once, not once for each of its thousands of marks.
  const on = new Map<string, Device | null>();
  for (const m of Object.values(state.thread_marks || {})) {
    if (machine && m.machine !== machine) continue;
    if (!on.has(m.machine)) on.set(m.machine, deviceHere(m.machine));
    if (apply(m, on.get(m.machine))) n++;
  }
  return n;
}

// Marks set before they traveled: what this page has set on its machines' threads and agents that no mark says yet.
// -> how many it kept.
export function before(): number {
  if (!listed()) return 0;
  let n = 0;
  for (const D of relay.devices.values()) {
    const machine = machineOfDevice(D);
    if (!machine || accounts.deviceById(D.id)?.revoked) continue;
    const s = D.store.state;
    const keep = (of: "post" | "agent", local: string, set: Marks) => {
      const id = markId(of, machine, local);
      const have = state.thread_marks?.[id]?.set || {};
      for (const f of Object.keys(set)) if (have[f]) delete set[f];
      if (!Object.keys(set).length) return;
      commit({ t: "mark.set", id, machine, of, local, set });
      n++;
    };
    for (const x of Object.values(s.sessions)) {
      if (relay.shadowed(D, x.id)) continue;
      // Its pull requests this page linked or unlinked (its machine sends the rest), and where each stands as read here.
      const prs: Marks = {};
      for (const pr of Object.values(x.prs || {})) {
        const link = linkOf(pr);
        if (!link) continue;
        if (link.off || link.how === "branch" || link.how === "you") prs[prMark(link.url)] = { v: link, at: LONG_AGO };
        if (pr.gh) prs[ghMark(link.url)] = { v: pr.gh, at: pr.read || LONG_AGO };
      }
      keep("post", x.id, { ...(x.archived ? { archived: { v: true, at: x.archived_at || LONG_AGO } } : {}), ...(x.hidden ? { hidden: { v: true, at: x.hidden_at || LONG_AGO } } : {}), ...(x.dismissed ? { dismissed: { v: x.dismissed, at: LONG_AGO } } : {}), ...prs });
    }
    for (const a of Object.values(s.agents)) {
      if (relay.shadowed(D, a.id)) continue;
      const pic = a.avatar ? travelling(a.avatar) : null;
      keep("agent", a.id, { ...(a.hidden ? { hidden: { v: true, at: LONG_AGO } } : {}), ...(a.named && a.name ? { name: { v: a.name, at: LONG_AGO } } : {}), ...(pic ? { avatar: { v: pic, at: LONG_AGO } } : {}), ...(a.bio ? { bio: { v: a.bio, at: LONG_AGO } } : {}), ...Object.fromEntries((a.feed_off || []).map((job) => [feedMark(job), { v: false, at: LONG_AGO }])) });
    }
  }
  if (n) log(`marks: kept what was set on ${n} thread${n === 1 ? "" : "s"} and agents before it went to your other pages`);
  return n;
}

// What another page set, as records.ts took it: set here.
export function took(mark: ThreadMark): void {
  apply(mark);
}
// A machine sent its threads (its state, whole), or a thread new here: the marks for them that came before them.
const due = new Set<string>();
export function hear(D: Device, op?: { t?: string } | null): void {
  if (op && op.t !== "session.hello" && op.t !== "agent.hello") return;
  const machine = machineOfDevice(D);
  if (!machine || due.has(machine) || !Object.keys(state.thread_marks || {}).length) return;
  due.add(machine);
  setTimeout(() => {
    due.delete(machine);
    const n = applyAll(machine);
    if (n) log(`marks: set ${n} mark${n === 1 ? "" : "s"} from your other pages on ${D.name}'s threads and agents`);
  }, 1000).unref();
}

// Marks travel once you've signed which machines are hubs (`isListed`); a picture's bytes come from your other pages
// (`pictures`). What was set before, and what came before the threads it's for, once this page is up.
export function startMarks(isListed: () => boolean, pictures?: (pic: Avatar) => Promise<Buffer | null>): void {
  listed = isListed;
  if (pictures) pictureFrom = pictures;
  sayMarked(kept);
  setTimeout(() => {
    before();
    const n = applyAll();
    if (n) log(`marks: set ${n} mark${n === 1 ? "" : "s"} from your other pages`);
  }, 5e3).unref();
}
