// Notifications on your phones (agentbook's app, server/api/phones.ts): what an agent asks, a thread that stopped on
// you, and the bell's news, each sealed for the phone it goes to (plugin/shared/phones.ts) and handed to
// agentbook-relay, which passes it to the phone's push service (PROTOCOL.md there, "Notifications"). Neither can read
// it.
//
// What a person should have up now is worked out from what the server has (`look`, server/api/phone-notes.ts), not from
// each change: after something changes (poke), what's up is compared with what each should have up. What's new goes out,
// once (phone_told, so not again after a restart), and what's been seen to since is taken back off the phone.
//
// While you're at a browser (a click or a word sent there in the last ACTIVE_MS), something waits HOLD_MS first, and
// doesn't go if you saw to it meanwhile: answering an agent at your desk doesn't buzz your pocket. A computer with the
// app is the desk: it's told at once (`early`, and taken back off it as anything is), and its phones after the wait.

import type { PhoneNote, PhonePush } from "../plugin/shared/phones.ts";
import { NOTE_MAX, isComputer, sealNote } from "../plugin/shared/phones.ts";
import type { Storage } from "../plugin/shared/storage.ts";
import { sha256 } from "../plugin/shared/hash.ts";
import { machineLogin, relayCall } from "../plugin/shared/machine-login.ts";
import type { Secrets } from "./secrets.ts";
import { PhoneTables } from "./storage/phones.ts";
import type { PhoneRow } from "./storage/phones.ts";

// What a person should have up: a notification, less what's said of it as it goes (`v`, `at`, the badge).
export type Want = Omit<PhoneNote, "v" | "badge" | "keys"> & { kind: "question" | "needs" | "news" };
// What the relay takes (agentbook-relay, POST /push), and what it answers: `gone`, the phone's token is dead.
export interface PushSend {
  provider: PhonePush["provider"];
  token: string;
  topic: string;
  environment: PhonePush["environment"];
  phone: string;
  sealed: string;
  quiet?: boolean;
  badge?: number;
  collapse?: string;
}
export interface PushAnswer {
  ok: boolean;
  gone?: boolean;
  again?: boolean;
  why?: string;
}
export interface PhonePushHost {
  storage: Storage;
  secrets: Secrets;
  // `up`: the keys of what they have up already.
  look: (uid: string, up: Set<string>) => { wants: Want[]; badge: number };
  send: (x: PushSend) => Promise<PushAnswer>;
  log?: (...a: unknown[]) => void;
  pokeMs?: number;
  holdMs?: number;
  // How long after a click at a browser (or the Mac app) they count as there.
  activeMs?: number;
  retryMs?: number;
}

const ACTIVE_MS = 2 * 60e3;
// What happened longer ago than this isn't said: a page that was off all night doesn't tell you its evening.
const STALE_MS = 10 * 60e3;
const KEEP_MS = 7 * 86400e3;

export function createPhonePush({ storage, secrets, look, send, log = () => {}, pokeMs = 1200, holdMs = 30e3, activeMs = ACTIVE_MS, retryMs = 5000 }: PhonePushHost) {
  const tables = storage.use(PhoneTables);
  const active = new Map<string, number>(); // uid -> when they last did something at a browser
  const timers = new Map<string, { due: number; t: ReturnType<typeof setTimeout> }>();
  // uid -> what went to their Macs while their phones wait. Not kept: after a restart a Mac is told again, which takes
  // the place of the one it has (collapseOf).
  const early = new Map<string, Set<string>>();
  const what = (phone: string) => `phones:${phone}:push`;
  const telling = new Set(tables.told()); // who has a phone that takes any: nobody else costs anything

  // Where a phone's go, or null: none, or sealed with a key this server no longer has (it registers again as it opens).
  const pushOf = (p: PhoneRow): PhonePush | null => {
    const { value } = p.push ? secrets.open(p.push, what(p.id)) : { value: null };
    return value ? (JSON.parse(value) as PhonePush) : null;
  };
  function keep(p: PhoneRow, push: PhonePush): void {
    const was = pushOf(p);
    tables.setPush(p.id, secrets.seal(JSON.stringify(push), what(p.id)));
    if (!telling.has(p.user_id)) {
      telling.add(p.user_id);
      // What's up already isn't news to a phone just added: it starts from here.
      if (!was) for (const w of look(p.user_id, new Set()).wants) tables.tell(p.user_id, w.key, new Date().toISOString());
    }
  }

  async function deliver(p: PhoneRow, push: PhonePush, note: PhoneNote, again = true): Promise<void> {
    let sealed = sealNote(note, push.secret, p.id);
    // Only its words can be long.
    for (let n = 400; sealed.length > NOTE_MAX && n >= 50; n /= 2) sealed = sealNote({ ...note, body: `${String(note.body || "").slice(0, n)}…`, title: String(note.title || "").slice(0, 120) }, push.secret, p.id);
    const r = await send({ provider: push.provider, token: push.token, topic: push.topic, environment: push.environment, phone: p.id, sealed, ...(note.kind === "clear" ? { quiet: true } : {}), ...(note.badge === undefined ? {} : { badge: note.badge }), ...(note.kind === "clear" ? {} : { collapse: collapseOf(note.key) }) }).catch((e): PushAnswer => ({ ok: false, again: true, why: e.message }));
    if (r.ok) return;
    if (r.gone) {
      tables.setPush(p.id, null);
      return log(`phone: ${p.name} takes no more notifications (the app is gone from it, or it asks again as it opens)`);
    }
    if (r.again && again) return void setTimeout(() => void deliver(p, push, note, false), retryMs).unref?.();
    log(`phone: a notification for ${p.name} didn't go: ${r.why}`);
  }
  const toAll = (uid: string, note: PhoneNote, only: (p: PhoneRow) => boolean = () => true) => {
    for (const p of tables.of(uid)) {
      const push = only(p) && pushOf(p);
      if (push) void deliver(p, push, note);
    }
  };
  const notComputer = (p: PhoneRow) => !isComputer(p);

  function sweep(uid: string): void {
    if (!tables.of(uid).some((p) => p.push)) return void telling.delete(uid);
    const now = Date.now();
    const up = new Set(tables.up(uid));
    const { wants, badge } = look(uid, up);
    const held = now - (active.get(uid) || 0) < activeMs;
    const ahead = early.get(uid) || new Set<string>();
    let later = 0;
    for (const w of wants) {
      if (up.has(w.key)) continue;
      const age = now - Date.parse(w.at);
      if (held && age < holdMs) {
        later = Math.max(later, holdMs - age);
        if (!ahead.has(w.key)) toAll(uid, { v: 1, ...w, badge }, isComputer);
        ahead.add(w.key);
        continue;
      }
      const sent = ahead.delete(w.key);
      if (!tables.tell(uid, w.key, new Date(now).toISOString()) || age > STALE_MS) continue;
      toAll(uid, { v: 1, ...w, badge }, sent ? notComputer : undefined);
    }
    const still = new Set(wants.map((w) => w.key));
    const keys = [...up].filter((k) => !still.has(k));
    for (const k of keys) tables.down(uid, k);
    const clear = (ks: string[], only?: (p: PhoneRow) => boolean) => ks.length && toAll(uid, { v: 1, kind: "clear", key: "clear", keys: ks.slice(0, 40), badge, at: new Date(now).toISOString() }, only);
    clear(keys);
    // Seen to while the phones waited: only the computers had it.
    const gone = [...ahead].filter((k) => !still.has(k));
    for (const k of gone) ahead.delete(k);
    clear(gone, isComputer);
    if (ahead.size) early.set(uid, ahead);
    else early.delete(uid);
    if (later) poke(uid, later + 50);
  }

  // Something changed for a person: look, a moment later (a burst of changes is one look).
  function poke(uid: string | null | undefined, ms = pokeMs): void {
    if (!uid || !telling.has(uid)) return;
    const due = Date.now() + ms;
    const t = timers.get(uid);
    if (t && t.due <= due) return;
    if (t) clearTimeout(t.t);
    const timer = setTimeout(() => {
      timers.delete(uid);
      try {
        sweep(uid);
      } catch (e) {
        log(`phone: couldn't look for what's new: ${e.stack || e}`);
      }
    }, ms);
    timer.unref?.();
    timers.set(uid, { due, t: timer });
  }
  const tidy = () => tables.forgetTold(new Date(Date.now() - KEEP_MS).toISOString());
  tidy();
  setInterval(tidy, 6 * 3600e3).unref();
  // Nothing says when what waits for a time of day comes due, nor what changed while this was off.
  setInterval(() => telling.forEach((uid) => poke(uid)), 60e3).unref();
  telling.forEach((uid) => poke(uid, 5000));

  return {
    keep,
    poke,
    pokeAll: () => telling.forEach((uid) => poke(uid)),
    // Signed out on these phones: what's up comes off, and nothing more goes until one signs in again and says where to.
    quiet(uid: string, which: (p: PhoneRow) => boolean): void {
      toAll(uid, { v: 1, kind: "clear", key: "clear", keys: tables.up(uid).slice(0, 40), badge: 0, at: new Date().toISOString() }, which);
      for (const p of tables.of(uid)) if (p.push && which(p)) tables.setPush(p.id, null);
    },
    // They did something at a browser just now.
    here: (uid: string) => void active.set(uid, Date.now()),
  };
}

// One notification for each thing: the next one about it takes its place. Seen by the relay and the push service, so a
// hash, not the thing's id.
const collapseOf = (key: string) => sha256(`agentbook note ${key}`).slice(0, 32);

// Through agentbook-relay, as this machine (its login in `home`). `instead`: an address that takes them in its place,
// with no login (AGENTBOOK_PUSH_URL: tests, and a demo in the Simulator).
export function relaySender(home: string, instead = process.env.AGENTBOOK_PUSH_URL || "") {
  return async (x: PushSend): Promise<PushAnswer> => {
    const login = instead ? null : machineLogin(home);
    if (!instead && !login) return { ok: false, why: "this machine isn't on an agentbook account" };
    const r = instead ? await fetch(instead, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(x), signal: AbortSignal.timeout(15e3) }).then((a) => ({ status: a.status, body: {} as { error?: string } })) : await relayCall<object>(login.relay, "POST", "/push", { body: x, login });
    if (r.status === 200) return { ok: true };
    if (r.status === 410) return { ok: false, gone: true };
    return { ok: false, again: r.status === 429 || r.status >= 500, why: r.status === 404 ? "the relay doesn't pass notifications on yet" : `the relay said ${r.status}${r.body.error ? ` (${r.body.error})` : ""}` };
  };
}
