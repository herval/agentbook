// Your profile on every page of yours: your name, bio, picture, theme and whether you're invisible (./presence.ts), as
// you set them on one of your machines' pages, go to every other page linked to it (server/mesh.ts), a spoke's too, as the person is the same on all of them
// (mesh.ts, samePerson). Without this a page kept what it had when it first linked, and never a picture.
//
// - Set here (POST /api/me, /api/me/avatar, /api/me/prefs): kept with when (`edited`), and sent over iroh to every page linked to this
//   one, with the picture's bytes when it's one, as a page can't show a picture it doesn't have.
// - Taken from another page (`take`): each one set there later than here is set here, field by field, as marks are
//   (plugin/shared/marks.ts); a picture only with its bytes, which must be the picture it says.
// - Set before profiles traveled: what this page has is kept as set long ago (LONG_AGO, `before`), so what's set since
//   on any page wins, and a page with none takes another's.
// - Sent to a page again only once what this page has changed since (`profile_sent`); to one that couldn't be reached,
//   a minute later. One with older code (404) gets it as this page next changes it, or as it sends its own; one that
//   takes a profile but not all that's in it now (`knows`) gets it again as its machine is next back, with newer code
//   maybe: a page that missed Invisible would go on saying you're online.
// Only between pages of one person: a page takes it for its own person only, from a machine of theirs linked to it.

import { isTheme, type ThemeId } from "../plugin/shared/themes.ts";
import { emojiOf } from "../plugin/shared/pictures.ts";
import { canonical } from "../plugin/shared/signed.ts";
import { LONG_AGO, replaces } from "../plugin/shared/marks.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import type { Avatar, Iso } from "../plugin/shared/types.ts";

export const PROFILE_PATH = "/api/cli/mesh/profile";
export const PROFILE_FIELDS = ["display_name", "bio", "avatar", "theme", "invisible"] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];
type Mark = { v: string | boolean | Avatar | null; at: Iso };
export type ProfileMarks = Partial<Record<ProfileField, Mark>>;
// The person as this page keeps them: what's unset is null (a name: their username shows).
export type Profile = { display_name: string | null; bio: string | null; avatar: Avatar | null; theme?: ThemeId; invisible?: boolean };

interface Deps {
  // This page's person, and their profile here.
  person: () => string | null;
  profileOf: (uid: string) => Profile | null;
  setProfile: (uid: string, set: Partial<Profile>) => void;
  // Your other machines' pages, linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // Where this page keeps what it knows of when each was set, and what it sent each page.
  meta: { get: (key: string) => string | null; set: (key: string, value: string) => void };
  // Pictures, by their hash: whether one's kept here, its bytes, and one kept from bytes.
  pictures: { has: (pic: Avatar) => boolean; read: (pic: Avatar) => Buffer | null; save: (buf: Buffer) => { image: string; type: string } };
  // After it took something from another page.
  took?: (fields: ProfileField[]) => void;
  log: (line: string) => void;
}

const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// A value as it's kept and goes, or undefined when it can't be one.
function clean(f: ProfileField, v: unknown): Mark["v"] | undefined {
  // A name: none ("") shows their username.
  if (f === "display_name") return typeof v === "string" && v.trim().length <= 60 ? v.trim() : undefined;
  if (f === "bio") return typeof v === "string" && v.trim().length <= 500 ? v.trim() : undefined;
  if (f === "theme") return isTheme(v) ? v : undefined;
  if (f === "invisible") return typeof v === "boolean" ? v : undefined;
  if (v === null) return null;
  const a = v as Avatar;
  if (!a || typeof a !== "object") return undefined;
  if (typeof a.emoji === "string") return emojiOf(a.emoji) === a.emoji ? { emoji: a.emoji } : undefined;
  return typeof a.image === "string" && /^[0-9a-f]{20}$/.test(a.image) && TYPES.includes(String(a.type)) ? { image: a.image, type: a.type } : undefined;
}
// What a page that doesn't say takes; and before what was sent to one that took only some of it (`profile_sent`).
const KNOWN = ["display_name", "bio", "avatar", "theme"];
const PART = "part:";
const unset = (v: Mark["v"] | undefined) => v === undefined || v === null || v === "";
const picOf = (v: Mark["v"] | undefined): Avatar | null => (v && typeof v === "object" && v.image ? v : null);

export function createProfile(d: Deps) {
  const read = <T>(key: string, none: T): T => {
    try {
      return (JSON.parse(d.meta.get(key) || "null") as T) ?? none;
    } catch {
      return none;
    }
  };
  let kept = read<{ person: string | null; set: ProfileMarks }>("profile_marks", { person: null, set: {} });
  const sent = read<Record<string, string>>("profile_sent", {});
  const keep = () => d.meta.set("profile_marks", JSON.stringify(kept));
  const keepSent = () => d.meta.set("profile_sent", JSON.stringify(sent));

  // This page's person's marks (none, for another person than the one kept for).
  function mine(): ProfileMarks | null {
    const uid = d.person();
    if (!uid) return null;
    if (kept.person !== uid) kept = { person: uid, set: {} };
    return kept.set;
  }
  // What this page has that no mark says yet, kept as set long ago. -> how many.
  function before(): number {
    const set = mine();
    const p = set && d.profileOf(kept.person);
    if (!p) return 0;
    let n = 0;
    for (const f of PROFILE_FIELDS) {
      const v = clean(f, p[f]);
      if (set[f] || unset(v)) continue;
      set[f] = { v, at: LONG_AGO };
      n++;
    }
    if (n) keep();
    return n;
  }

  // You set these here: kept as set now (later than any kept, should another page's clock be ahead), and sent.
  function edited(fields: ProfileField[]): void {
    const set = mine();
    const p = set && d.profileOf(kept.person);
    if (!p || !fields.length) return;
    const now = new Date().toISOString();
    for (const f of fields) {
      const v = clean(f, p[f]) ?? (f === "avatar" ? null : "");
      const was = set[f]?.at || "";
      set[f] = { v, at: was >= now ? new Date(Date.parse(was) + 1).toISOString() : now };
    }
    keep();
    before();
    soon(0);
  }

  // Another page's (`from`, its name here): each one set there later than here, set here. -> the fields it set, or
  // why it took none.
  function take(body: unknown, from: string): { took: ProfileField[] } | { error: string; status: number } {
    const b = body as { person?: unknown; set?: unknown; picture?: unknown } | null;
    const set = mine();
    if (!set) return { error: "Nobody is on this page yet.", status: 409 };
    if (!b || b.person !== kept.person) return { error: "That's another person's profile than this page's.", status: 409 };
    before();
    const got = (b.set && typeof b.set === "object" ? b.set : {}) as Record<string, Partial<Mark> | undefined>;
    const took: ProfileField[] = [];
    const patch: Partial<Profile> = {};
    for (const f of PROFILE_FIELDS) {
      const m = got[f];
      const v = m && typeof m === "object" ? clean(f, m.v) : undefined;
      if (!m || v === undefined || typeof m.at !== "string" || Number.isNaN(Date.parse(m.at)) || !replaces(set[f], { v, at: m.at })) continue;
      const pic = picOf(v);
      if (pic && !d.pictures.has(pic)) {
        let saved: { image: string; type: string } | null = null;
        try {
          saved = typeof b.picture === "string" ? d.pictures.save(Buffer.from(b.picture, "base64")) : null;
        } catch {}
        if (saved?.image !== pic.image || saved.type !== pic.type) {
          d.log(`profile: ${from}'s page sent your picture without its bytes, or with another's: kept the one here`);
          continue;
        }
      }
      set[f] = { v, at: m.at };
      patch[f] = v as never;
      took.push(f);
    }
    if (took.length) {
      d.setProfile(kept.person, patch);
      keep();
      d.log(`profile: took your ${took.map((f) => (f === "display_name" ? "name" : f === "avatar" ? "picture" : f)).join(", ")} from ${from}'s page`);
      d.took?.(took);
    }
    // That page has what this one has now: nothing to send it back. Else it gets this page's, as do the others.
    if (PROFILE_FIELDS.every((f) => canonical(set[f] ?? null) === canonical(got[f] ?? null))) {
      sent[from] = canonical(set);
      keepSent();
    }
    soon();
    return { took };
  }

  // The pages that take it: your other machines' that have one, linked over iroh.
  const pages = () => d.peers().filter((r) => r.site && r.key && r.machine);
  // The pages being sent to now, and those asked again meanwhile; and how many times in a row each couldn't be reached
  // (tried again a minute later, three times, then as it's next heard from).
  const busy = new Set<string>();
  const again = new Set<string>();
  const missed: Record<string, number> = {};
  // Pages heard from since they were last sent to, which may have newer code than they had then.
  const back = new Set<string>();
  async function sendTo(row: PeerRow): Promise<void> {
    const set = mine();
    if (!set) return;
    if (busy.has(row.name)) return void again.add(row.name);
    before();
    const sig = canonical(set);
    const part = sent[row.name]?.startsWith(PART) && sent[row.name].slice(PART.length) === sig;
    if (!Object.keys(set).length || sent[row.name] === sig || (part && !back.has(row.name))) return;
    back.delete(row.name);
    busy.add(row.name);
    try {
      const pic = picOf(set.avatar?.v);
      const bytes = pic && d.pictures.read(pic);
      const body = JSON.stringify({ person: kept.person, set, ...(bytes ? { picture: bytes.toString("base64") } : {}) });
      const r = await d.fetch(row, PROFILE_PATH, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30e3) });
      if (r.status >= 500) throw new Error(`its page answered ${r.status}`);
      if (!r.ok) return void d.log(`profile: ${row.name}'s page didn't take your profile (${r.status})`);
      const { knows } = (await r.json().catch(() => ({}))) as { knows?: unknown };
      const all = (Object.keys(set) as ProfileField[]).every((f) => (Array.isArray(knows) ? knows : KNOWN).includes(f));
      sent[row.name] = all ? sig : PART + sig;
      keepSent();
      delete missed[row.name];
    } catch (e) {
      const n = (missed[row.name] = (missed[row.name] || 0) + 1);
      d.log(`profile: couldn't send ${row.name}'s page your profile (${e.cause?.message || e.message}): ${n <= 3 ? "again in a minute" : "again once it's back"}`);
      if (n <= 3) soon(60e3);
    } finally {
      busy.delete(row.name);
      if (again.delete(row.name)) soon(0);
    }
  }
  // Sent once, soon (`ms`): a sooner send than the one due takes its place.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = 0;
  function soon(ms = 2000): void {
    if (timer && due <= Date.now() + ms) return;
    if (timer) clearTimeout(timer);
    due = Date.now() + ms;
    timer = setTimeout(() => {
      timer = null;
      for (const row of pages()) void sendTo(row);
    }, ms);
    timer.unref?.();
  }

  // A machine of yours is back.
  function hello(name: string): void {
    if (name) back.add(name);
    soon();
  }

  return { edited, take, before, soon, hello, sendTo, marks: () => mine() };
}
