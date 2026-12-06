// What you set on a thread or an agent travels to your other machines' pages (plugin/shared/marks.ts): archived and
// hidden on a thread; hidden, its name, its picture and its bio on an agent. Each page keeps those on its copy of the
// machine's store, which nothing sends on, so without this a thread archived on one page stayed in the feed of every
// other, and an agent's picture showed only on the page it was set on.
//
// - Set here by hand (markAll, core/refs.ts): kept as a mark (mark.set), which records.ts sends to the pages it sends
//   that machine's records to. Only once you've signed which machines are hubs, as every record.
// - Set on another page: records.ts takes it (by when each mark was set), and it's set here (apply), on the thread or
//   agent of that machine by its id there. A thread written in after it was archived there isn't archived here: it came
//   back on that page too (unarchive, reducers/common.ts), or would have, had it heard that message first.
// - Set before marks traveled (`before`): each thread archived or hidden here, and each agent hidden or renamed, that
//   no mark says yet, kept as one now, with when it was set as far as this page knows (an agent's, LONG_AGO).
// - A mark for a thread this page doesn't have yet is set once its machine sends it (hear).
// - A picture goes as its hash: a page that lacks its bytes asks your other pages for them (`pictureFrom`, given by
//   main.ts), and sets it once one has them. An agent's picture is kept in the avatars folder for that (one an agent
//   set itself came as a blob of its machine's).
import { avatarOf, LONG_AGO, markId } from "../../plugin/shared/marks.ts";
import { canonical } from "../../plugin/shared/signed.ts";
import type { Avatar, ThreadMark } from "../../plugin/shared/types.ts";
import type { Device } from "../relay.ts";
import { accounts, blobs, commit, log, relay, state } from "../core/state.ts";
import { hasPicture, savePicture } from "../avatars.ts";
import { agentRef, markHere, ownerOf, postRef, sayMarked } from "../core/refs.ts";
import { idHere, machineOfDevice } from "../core/machines.ts";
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

// Kept as you set it here: archived or hidden on a thread (session.flag), hidden or renamed on an agent.
function kept(ref: { D: Device; local: string; s?: { archived_at?: string | null; hidden_at?: string | null } }, field: "post" | "agent", op: { t: string; archived?: boolean; hidden?: boolean; name?: string; bio?: string; avatar?: Avatar | null; default?: boolean }) {
  if (!listed()) return;
  const machine = machineOfDevice(ref.D);
  if (!machine || !ref.local) return;
  const now = new Date().toISOString();
  const set: Marks = {};
  if (field === "post" && op.t === "session.flag") {
    if (typeof op.archived === "boolean") set.archived = { v: op.archived, at: (op.archived && ref.s?.archived_at) || now };
    if (typeof op.hidden === "boolean") set.hidden = { v: op.hidden, at: (op.hidden && ref.s?.hidden_at) || now };
  }
  if (field === "agent" && op.t === "agent.hidden") set.hidden = { v: !!op.hidden, at: now };
  if (field === "agent" && op.t === "agent.rename" && op.name?.trim()) set.name = { v: op.name.trim(), at: now };
  // Its picture and bio, as you set them here or it did (not the picture its runtime gives it: its machine's own).
  if (field === "agent" && ((op.t === "agent.avatar" && !op.default) || op.t === "agent.profile")) {
    const pic = op.avatar !== undefined ? travelling(op.avatar) : undefined;
    if (pic !== undefined) set.avatar = { v: pic, at: now };
    if (op.t === "agent.profile" && typeof op.bio === "string") set.bio = { v: op.bio, at: now };
  }
  if (Object.keys(set).length) commit({ t: "mark.set", id: markId(field, machine, ref.local), machine, of: field, local: ref.local, set });
}

// A mark set here, on the thread or agent it's for, where this page has it and it isn't so already. -> whether it set
// anything.
export function apply(mark: ThreadMark): boolean {
  const id = idHere({ machine: mark.machine, local: mark.local });
  if (!id) return false;
  let did = false;
  if (mark.of === "post") {
    const p = postRef(id);
    if (!p) return false;
    const { archived: a, hidden: h } = mark.set;
    // Archived there, unless you wrote in it since (it came back); brought back there, unless archived here since, or
    // you stopped following it (it stays archived until you follow it again).
    if (a?.v === true && !p.s.archived && !(String(p.s.wrote || "") >= a.at)) {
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
    return did;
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
  for (const m of Object.values(state.thread_marks || {})) if ((!machine || m.machine === machine) && apply(m)) n++;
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
      keep("post", x.id, { ...(x.archived ? { archived: { v: true, at: x.archived_at || LONG_AGO } } : {}), ...(x.hidden ? { hidden: { v: true, at: x.hidden_at || LONG_AGO } } : {}) });
    }
    for (const a of Object.values(s.agents)) {
      if (relay.shadowed(D, a.id)) continue;
      const pic = a.avatar ? travelling(a.avatar) : null;
      keep("agent", a.id, { ...(a.hidden ? { hidden: { v: true, at: LONG_AGO } } : {}), ...(a.named && a.name ? { name: { v: a.name, at: LONG_AGO } } : {}), ...(pic ? { avatar: { v: pic, at: LONG_AGO } } : {}), ...(a.bio ? { bio: { v: a.bio, at: LONG_AGO } } : {}) });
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
