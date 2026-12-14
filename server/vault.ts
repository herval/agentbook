// Vault (design/vault.md): each person's named keys, for their agents to run commands with. A value is sealed on its
// own with the server's secret key (secrets.ts, `vault:<id>`), shown once as it's typed and never again: the page sees
// its name, its note and a hint (sk_live_••••a9F2), and a command gets it through `agentbook-cli vault run`, which asks
// for it here (server/api/cli.ts, `vault/get`) for the thread it runs in. Every handout is logged, kept 90 days.
//
// Who gets a key: every agent of its person's on their hubs (step 1 of the design). Not a spoke, nor a cloud machine
// (they're the boxes you trust less, and get a key only when it's ticked for them: later), and never another person.
// The routes say which machine asks; this says what it may have.
//
// Every hub keeps the same keys (hub-vault.ts carries them): a key added, replaced, noted or removed on one hub's page
// goes to the others (share), each sealing it with its own secret key as it takes it (takeShared). For each name the
// copy that changed later wins, and a key removed after another hub's copy last changed goes from there too.

import crypto from "node:crypto";
import type { Storage } from "../plugin/shared/storage.ts";
import type { Secrets } from "./secrets.ts";
import { VaultTables } from "./storage/vault.ts";
import type { VaultRow } from "./storage/vault.ts";
import { KEYS_MAX, MASK_MIN, NOTE_MAX, hintOf, markOf, nameError, parseEnv, valueError } from "../plugin/shared/vault.ts";

export const LOG_DAYS = 90;
const DAY = 86400e3;
// How long a removed key's name is kept, for your other hubs to remove theirs: one off longer than that keeps it.
export const GONE_DAYS = 30;

// What one hub tells another of a person's Vault: each key with its value opened (the link between two machines of
// yours is encrypted, and each seals it with its own secret key), and the names removed lately, with when.
export interface SharedKey {
  name: string;
  note: string;
  value: string;
  created: string;
  updated: string;
  changed: string;
  made: string;
}
export interface SharedVault {
  keys: SharedKey[];
  gone: Record<string, string>;
}

// A handout, as the log keeps it: which thread and agent, on which machine, what command, and how.
export interface Handout {
  agent?: string | null; // the agent's name
  agent_id?: string | null;
  post?: string | null; // the thread, by its id here
  title?: string | null; // the thread's title then
  workspace?: string | null;
  machine: string;
  command?: string | null;
  how: "run" | "mask";
}
// A key as the page shows it: never its value.
export interface KeyView {
  id: string;
  name: string;
  note: string;
  hint: string;
  created: string;
  updated: string;
  uses: number;
  last: (Handout & { at: string }) | null;
}

export class VaultError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type Vault = ReturnType<typeof createVault>;
export function createVault({ storage, secrets, log = () => {} }: { storage: Storage; secrets: Secrets; log?: (s: string) => void }) {
  const tables = storage.use(VaultTables);
  const what = (id: string) => `vault:${id}`;
  const now = () => new Date().toISOString();
  // A time after `t`, so what's said then is the later one, even with a clock a little behind.
  const after = (t: string) => new Date(Math.max(Date.now(), (Date.parse(t) || 0) + 1)).toISOString();
  const iso = (t: unknown): string | null => (typeof t === "string" && t.length <= 40 && Number.isFinite(Date.parse(t)) ? new Date(Date.parse(t)).toISOString() : null);
  // Who hears that a key changed here, by your hand (not one your other hubs sent): api/mesh.ts sends it on to them.
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const f of listeners) f();
  };
  const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const mustSeal = () => {
    if (!secrets.ready) throw new VaultError(secrets.problem || "agentbook-server has no secret key, so it keeps no vault.", 503);
  };
  const parse = (data: string): Handout | null => {
    try {
      return JSON.parse(data);
    } catch {
      return null;
    }
  };

  const view = (r: VaultRow, last: Map<string, { at: string; data: string; n: number }>): KeyView => {
    const l = last.get(r.id);
    return { id: r.id, name: r.name, note: r.note, hint: r.hint, created: r.created, updated: r.updated, uses: l?.n || 0, last: l ? { ...(parse(l.data) || { machine: "", how: "run" }), at: l.at } : null };
  };
  function put(owner: string, name: string, value: string, note: string | undefined, replace: boolean): VaultRow {
    mustSeal();
    const bad = nameError(name) || valueError(value);
    if (bad) throw new VaultError(bad);
    const was = tables.named(owner, name);
    if (was && !replace) throw new VaultError(`You have ${name} already: replace it, or pick another name.`, 409);
    if (!was && tables.count(owner) >= KEYS_MAX) throw new VaultError(`A vault keeps at most ${KEYS_MAX} keys.`);
    const id = was?.id || crypto.randomBytes(9).toString("base64url");
    const at = now();
    const row: VaultRow = { id, owner, name, note: note === undefined ? was?.note || "" : clip(note, NOTE_MAX), value: secrets.seal(value, what(id)), hint: hintOf(value), created: was?.created || at, updated: at, changed: was ? after(was.changed) : at, made: "" };
    tables.put(row);
    return row;
  }

  const vault = {
    get ready() {
      return secrets.ready;
    },
    get problem() {
      return secrets.problem;
    },
    // A person's keys, as their page shows them.
    list(owner: string): KeyView[] {
      const last = tables.lastOf(owner);
      return tables.of(owner).map((r) => view(r, last));
    },
    // The names (and notes) their agents may use, as ab_vault and the brief say them.
    names(owner: string): { name: string; note: string }[] {
      return tables.of(owner).map((r) => ({ name: r.name, note: r.note }));
    },
    count: (owner: string) => tables.count(owner),
    // What changes whenever a key is added, replaced or removed: a machine that sees it change drops what it holds.
    stamp(owner: string): string {
      const rows = tables.of(owner);
      if (!rows.length) return "";
      return crypto.createHash("sha256").update(rows.map((r) => `${r.id}:${r.updated}`).join(",")).digest("base64url").slice(0, 12);
    },
    add(owner: string, { name, value, note }: { name?: unknown; value?: unknown; note?: unknown }): KeyView {
      const row = put(owner, String(name ?? "").trim(), typeof value === "string" ? value : "", note == null ? "" : String(note), false);
      log(`vault: ${row.name} added`);
      changed();
      return view(row, new Map());
    },
    // A .env's lines, one key each. `replace`: the names already there to write over; the rest of those are left
    // out. -> what went in, what was left as it was, and the notes on lines that weren't keys.
    paste(owner: string, text: string, replace: string[] = []): { added: string[]; replaced: string[]; kept: string[]; notes: string[] } {
      mustSeal();
      const { keys, notes } = parseEnv(text);
      const over = new Set(replace);
      const out = { added: [] as string[], replaced: [] as string[], kept: [] as string[], notes };
      storage.transaction(() => {
        for (const k of keys) {
          const had = !!tables.named(owner, k.name);
          if (had && !over.has(k.name)) {
            out.kept.push(k.name);
            continue;
          }
          put(owner, k.name, k.value, undefined, true);
          (had ? out.replaced : out.added).push(k.name);
        }
      });
      log(`vault: a .env pasted, ${out.added.length} keys added and ${out.replaced.length} replaced`);
      if (out.added.length || out.replaced.length) changed();
      return out;
    },
    replace(owner: string, id: string, value: unknown): KeyView {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      const row = put(owner, was.name, typeof value === "string" ? value : "", undefined, true);
      log(`vault: ${row.name} replaced`);
      changed();
      return view(row, tables.lastOf(owner));
    },
    note(owner: string, id: string, note: unknown): KeyView {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      // Its value is still the one it was, from wherever it came: only its note changed, here.
      tables.put({ ...was, note: clip(note, NOTE_MAX), changed: after(was.changed) });
      changed();
      return view(tables.get(owner, id), tables.lastOf(owner));
    },
    remove(owner: string, id: string): string {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      tables.remove(owner, id);
      tables.setGone(owner, was.name, after(was.changed));
      log(`vault: ${was.name} removed`);
      changed();
      return was.name;
    },
    // A key's handouts, newest first.
    log(owner: string, id: string): (Handout & { at: string })[] {
      if (!tables.get(owner, id)) throw new VaultError("No such key.", 404);
      return tables.log(id).map((r) => ({ ...(parse(r.data) || { machine: "", how: "run" as const }), at: r.at }));
    },
    // Keys handed to a command: { values: { NAME: value }, missing: [names there's no key for] }, each one given
    // logged. A key that can't be opened (sealed with another secret key) is missing, and the log of the server says
    // why.
    take(owner: string, names: string[], who: Handout): { values: Record<string, string>; missing: string[] } {
      mustSeal();
      const values: Record<string, string> = {};
      const missing: string[] = [];
      const given: VaultRow[] = [];
      for (const name of [...new Set(names)]) {
        const r = nameError(name) ? null : tables.named(owner, name);
        const open = r ? secrets.open(r.value, what(r.id)) : null;
        if (!r || open?.value == null) {
          if (r) log(`vault: ${name} can't be opened: ${open?.error}`);
          missing.push(name);
          continue;
        }
        values[name] = open.value;
        given.push(r);
      }
      // The command as it's logged: a value it has in it (pasted where it shouldn't be) is its mark there.
      let command = who.command ? String(who.command) : null;
      for (const [name, v] of Object.entries(values)) if (command && v.length >= MASK_MIN) command = command.split(v).join(markOf(name));
      const at = now();
      for (const r of given) tables.logged(r.id, owner, at, { ...who, command: command ? clip(command, 300) : null });
      return { values, missing };
    },
    // Everything of a person's, their account deleted.
    forget(owner: string) {
      tables.forget(owner);
    },
    // The log past 90 days, gone, and the names of keys removed over 30 days ago.
    prune(at = Date.now()) {
      tables.prune(new Date(at - LOG_DAYS * DAY).toISOString());
      tables.pruneGone(new Date(at - GONE_DAYS * DAY).toISOString());
    },
    // A key added, replaced, noted or removed here, by your hand. -> a call that stops hearing it.
    onChange(f: () => void): () => void {
      listeners.add(f);
      return () => void listeners.delete(f);
    },

    // ---------- your other hubs (hub-vault.ts, api/mesh.ts) ----------
    // What this page tells them of a person's Vault (`self`: this page's machine, for the keys set here). A key that
    // can't be opened here (sealed with another secret key) isn't told: the server's log says why.
    share(owner: string, self: string): SharedVault {
      const keys: SharedKey[] = [];
      for (const r of tables.of(owner)) {
        const open = secrets.open(r.value, what(r.id));
        if (open?.value == null) {
          log(`vault: ${r.name} isn't sent to your other hubs, as it can't be opened here: ${open?.error}`);
          continue;
        }
        keys.push({ name: r.name, note: r.note, value: open.value, created: r.created, updated: r.updated, changed: r.changed || r.updated, made: r.made || self });
      }
      const cutoff = Date.now() - GONE_DAYS * DAY;
      const gone = Object.fromEntries(Object.entries(tables.gone(owner)).filter(([, at]) => Date.parse(at) > cutoff));
      return { keys, gone };
    },
    // What another hub told (`from`: its name, `machine`: its id): each key that changed there later than here, kept
    // here sealed with this server's secret key, and each removed there after it last changed here, removed. Keys
    // this one hears of are told on to your other hubs too, as yours are (`onChange`). -> the names that changed here.
    takeShared(owner: string, body: unknown, { from, machine }: { from: string; machine: string }): string[] {
      mustSeal();
      const b = (body && typeof body === "object" ? body : {}) as { keys?: unknown; gone?: unknown };
      const took: string[] = [];
      const cutoff = Date.now() - GONE_DAYS * DAY;
      storage.transaction(() => {
        const gone = tables.gone(owner);
        for (const [name, t] of Object.entries(b.gone && typeof b.gone === "object" ? (b.gone as Record<string, unknown>) : {}).slice(0, 2 * KEYS_MAX)) {
          const at = iso(t);
          if (!at || nameError(name) || Date.parse(at) < cutoff || (gone[name] && gone[name] >= at)) continue;
          const here = tables.named(owner, name);
          // One changed here since it was removed there stays, and goes to the others again.
          if (here && (here.changed || here.updated) >= at) continue;
          if (here) tables.remove(owner, here.id);
          tables.setGone(owner, name, at);
          gone[name] = at;
          if (here) {
            log(`vault: ${name} removed, as ${from}'s page did`);
            took.push(name);
          }
        }
        for (const x of Array.isArray(b.keys) ? b.keys.slice(0, KEYS_MAX) : []) {
          const k = (x && typeof x === "object" ? x : {}) as Partial<Record<keyof SharedKey, unknown>>;
          const name = typeof k.name === "string" ? k.name : "";
          const value = typeof k.value === "string" ? k.value : "";
          const changedAt = iso(k.changed);
          if (nameError(name) || valueError(value) || !changedAt) continue;
          // Removed after that copy last changed: here, or there and heard of above.
          if (gone[name] && gone[name] >= changedAt) continue;
          const here = tables.named(owner, name);
          if (here && (here.changed || here.updated) >= changedAt) continue;
          if (!here && tables.count(owner) >= KEYS_MAX) {
            log(`vault: ${name} from ${from}'s page isn't kept: a vault keeps at most ${KEYS_MAX} keys`);
            continue;
          }
          const id = here?.id || crypto.randomBytes(9).toString("base64url");
          const made = typeof k.made === "string" && /^[\w.-]{1,100}$/.test(k.made) ? k.made : machine;
          tables.put({ id, owner, name, note: clip(k.note, NOTE_MAX), value: secrets.seal(value, what(id)), hint: hintOf(value), created: here?.created || iso(k.created) || changedAt, updated: iso(k.updated) || changedAt, changed: changedAt, made });
          log(`vault: ${name} ${here ? "changed" : "added"}, as ${from}'s page had it`);
          took.push(name);
        }
      });
      if (took.length) changed();
      return took;
    },
    // This page's machine became a spoke: the keys your hubs sent it go (`self`: its machine; one set here stays, and
    // a spoke's page keeps no vault anyway). -> how many.
    dropShared(owner: string, self: string | null): number {
      const theirs = tables.of(owner).filter((r) => r.made && r.made !== self);
      for (const r of theirs) tables.remove(owner, r.id);
      if (theirs.length) log(`vault: dropped ${theirs.length} key${theirs.length === 1 ? "" : "s"} your hubs sent, as this page's machine is a spoke now`);
      return theirs.length;
    },
  };
  vault.prune();
  setInterval(() => vault.prune(), DAY).unref();
  return vault;
}
