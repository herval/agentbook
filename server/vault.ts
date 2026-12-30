// Vault (design/vault.md): each person's named keys, for their agents to run commands with. A value is sealed on its
// own with the server's secret key (secrets.ts, `vault:<id>`): the page sees its name, its note and a hint
// (sk_live_••••a9F2), its person can have the value itself shown there (reveal), and a command gets it through `agentbook-cli vault run`, which asks
// for it here (server/api/cli.ts, `vault/get`) for the thread it runs in. Every handout is logged, kept 90 days.
//
// Who gets a key: every agent of its person's on their hubs, or only its threads in the workspaces picked for it (a
// command outside any thread, or in no workspace, gets only the keys for all of them). Not a spoke, nor a cloud machine
// (they're the boxes you trust less, and get a key only when it's ticked for them: later), and never another person.
// The routes say which machine asks, and which workspaces its thread is in; this says what it may have.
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
import type { VaultAsked } from "../plugin/shared/vault.ts";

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
  // The workspaces it's for, as your other pages know them; null, all of them. Left out while nobody ever said (or by
  // a page from before keys had them): the page that takes it keeps what it has.
  workspaces?: WorkspaceRef[] | null;
  // Its name before it was last renamed, so the other hubs rename theirs, its log with it.
  was?: string;
}
type WorkspaceRef = { id: string; machine: string | null };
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
  // `reveal`: shown to its person, on the page.
  how: "run" | "mask" | "reveal";
}
// A key as the page lists it: never its value.
export interface KeyView {
  id: string;
  name: string;
  note: string;
  hint: string;
  created: string;
  updated: string;
  // The workspaces whose threads may use it, by id; null, all of them.
  workspaces: string[] | null;
  // How many times it was handed to a command, and the last of those.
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
// How a value may be written in a file.
function formsOf(value: string): string[] {
  const json = JSON.stringify(value).slice(1, -1);
  const html = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const forms = [value, json, JSON.stringify(json).slice(1, -1), json.replace(/</g, "\\u003c"), html, html.replace(/"/g, "&quot;"), encodeURIComponent(value)];
  // Base64 takes three bytes at a time, so what it makes of the value depends on where in those it starts; the characters
  // at its ends hold bits of what's around it.
  const bytes = Buffer.from(value, "utf8");
  for (const at of [0, 1, 2]) {
    const b64 = Buffer.concat([Buffer.alloc(at), bytes]).toString("base64");
    const inner = b64.slice(Math.ceil((at * 8) / 6), Math.floor(((at + bytes.length) * 8) / 6));
    forms.push(inner, inner.replace(/\+/g, "-").replace(/\//g, "_"));
  }
  return [...new Set(forms)];
}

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

  // The workspaces a key is for, by id; null, all of them. One that can't be read is for none.
  const reachOf = (r: VaultRow): string[] | null => {
    if (!r.workspaces) return null;
    try {
      const ids = JSON.parse(r.workspaces);
      return ids === null ? null : Array.isArray(ids) ? ids.map(String) : [];
    } catch {
      return [];
    }
  };
  const reaches = (r: VaultRow, workspaces: string[]) => {
    const only = reachOf(r);
    return !only || only.some((w) => workspaces.includes(w));
  };
  const view = (r: VaultRow, last: Map<string, { at: string; data: string; n: number }>): KeyView => {
    const l = last.get(r.id);
    return { id: r.id, name: r.name, note: r.note, hint: r.hint, created: r.created, updated: r.updated, workspaces: reachOf(r), uses: l?.n || 0, last: l ? { ...(parse(l.data) || { machine: "", how: "run" }), at: l.at } : null };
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
    const row: VaultRow = { id, owner, name, note: note === undefined ? was?.note || "" : clip(note, NOTE_MAX), value: secrets.seal(value, what(id)), hint: hintOf(value), created: was?.created || at, updated: at, changed: was ? after(was.changed) : at, made: "", workspaces: was?.workspaces || "", was: was?.was || "" };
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
    // The names (and notes) a thread in these workspaces may use, as ab_vault and the brief say them (`workspaces`
    // null: every key's, for what a machine looks for in a command), and the names of the ones it may not.
    names(owner: string, workspaces: string[] | null): { keys: { name: string; note: string }[]; elsewhere: string[] } {
      const rows = tables.of(owner);
      const may = (r: VaultRow) => !workspaces || reaches(r, workspaces);
      return { keys: rows.filter(may).map((r) => ({ name: r.name, note: r.note })), elsewhere: rows.filter((r) => !may(r)).map((r) => r.name) };
    },
    count: (owner: string) => tables.count(owner),
    // What changes whenever a key is added, replaced, renamed, removed or for other workspaces: a machine that sees it change drops what it holds.
    stamp(owner: string): string {
      const rows = tables.of(owner);
      if (!rows.length) return "";
      return crypto.createHash("sha256").update(rows.map((r) => `${r.id}:${r.updated}:${r.name}:${r.workspaces}`).join(",")).digest("base64url").slice(0, 12);
    },
    // `workspaces`: the ones it's for, by id (the route says they're this person's); null or left out, all of them.
    add(owner: string, { name, value, note, workspaces = null }: { name?: unknown; value?: unknown; note?: unknown; workspaces?: string[] | null }): KeyView {
      const row = put(owner, String(name ?? "").trim(), typeof value === "string" ? value : "", note == null ? "" : String(note), false);
      if (workspaces) {
        row.workspaces = JSON.stringify(workspaces);
        tables.put(row);
      }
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
    // Another name for it: its value, note, workspaces and log stay. To your other hubs the old name is removed, and the
    // new one says what it was.
    rename(owner: string, id: string, to: unknown): KeyView {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      const name = String(to ?? "").trim();
      const bad = nameError(name);
      if (bad) throw new VaultError(bad);
      if (name !== was.name) {
        if (tables.named(owner, name)) throw new VaultError(`You have ${name} already: pick another name.`, 409);
        // Later than its last change, and than a key of the new name was removed.
        const gone = tables.gone(owner)[name] || "";
        const at = after(gone > was.changed ? gone : was.changed);
        storage.transaction(() => {
          tables.put({ ...was, name, was: was.name, changed: at });
          tables.setGone(owner, was.name, at);
        });
        log(`vault: ${was.name} renamed ${name}`);
        changed();
      }
      return view(tables.get(owner, id), tables.lastOf(owner));
    },
    // Which workspaces' threads may use it: all of them or only the ones picked (none, until one is), or one of those
    // put in or taken out.
    reach(owner: string, id: string, to: { all: boolean } | { workspace: string; on: boolean }): KeyView {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      const only = reachOf(was);
      const next = "all" in to ? (to.all ? null : only || []) : [...(only || []).filter((w) => w !== to.workspace), ...(to.on ? [to.workspace] : [])];
      tables.put({ ...was, workspaces: JSON.stringify(next), changed: after(was.changed) });
      log(`vault: ${was.name} is for ${next ? `${next.length} workspace${next.length === 1 ? "" : "s"}` : "all workspaces"}`);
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
    // A change an agent asks for (ab_vault): why it can't be made now, or null. `asked`: when it was, once its person
    // says yes. A key they changed since isn't the one the question was about (they may have put a good value in place
    // of the bad one it named), so a yes doesn't remove it. One that's made already is nothing to stop a yes for: the
    // answer may be on its way a second time.
    cant(owner: string, a: VaultAsked, asked: string | null = null): string | null {
      if (!secrets.ready) return secrets.problem || "agentbook-server has no secret key, so it keeps no vault.";
      const rows = a.names.map((n) => tables.named(owner, n));
      const [name, row] = [a.names[0], rows[0]];
      if (a.do === "remove") {
        const since = asked && rows.find((r) => r && (r.changed || r.updated) > asked);
        if (since) return `${since.name} changed after this was asked. Remove ${since.name} in Settings › Vault.`;
        return asked || rows.every(Boolean) ? null : `There's no ${a.names.find((_, i) => !rows[i])} in the Vault.`;
      }
      if (a.do === "rename") {
        const to = tables.named(owner, a.to);
        if (asked && !row && to?.was === name) return null;
        if (row && to) return `You have ${a.to} already.`;
      }
      return row || (asked && a.do === "replace") ? null : `There's no ${name} in the Vault.`;
    },
    // Made, on its person's yes: what's already so is left. A new value isn't: its card takes it (api/vault.ts).
    make(owner: string, a: VaultAsked): void {
      for (const name of a.names) {
        const row = tables.named(owner, name);
        if (!row) continue;
        if (a.do === "remove") vault.remove(owner, row.id);
        else if (a.do === "rename") vault.rename(owner, row.id, a.to);
        else if (a.do === "note") vault.note(owner, row.id, a.to);
      }
    },
    // A key's handouts, newest first.
    log(owner: string, id: string): (Handout & { at: string })[] {
      if (!tables.get(owner, id)) throw new VaultError("No such key.", 404);
      return tables.log(id).map((r) => ({ ...(parse(r.data) || { machine: "", how: "run" as const }), at: r.at }));
    },
    // Keys handed to a command of a thread in these workspaces: { values: { NAME: value }, missing: [names it gets no
    // key for], elsewhere: [the ones of those there is a key for, in other workspaces] }, each one given logged. A key that can't be opened (sealed with another secret key) is missing, and the log of the server says
    // why.
    take(owner: string, names: string[], who: Handout, workspaces: string[] = []): { values: Record<string, string>; missing: string[]; elsewhere: string[] } {
      mustSeal();
      const values: Record<string, string> = {};
      const missing: string[] = [];
      const elsewhere: string[] = [];
      const given: VaultRow[] = [];
      for (const name of [...new Set(names)]) {
        const r = nameError(name) ? null : tables.named(owner, name);
        if (r && !reaches(r, workspaces)) {
          missing.push(name);
          elsewhere.push(name);
          continue;
        }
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
      return { values, missing, elsewhere };
    },
    // The names of the keys whose value is in any of `texts`, for what's about to go where others see it: as it is, as
    // JSON, HTML or an address has it, or in something kept as base64. Nothing of a value comes back, and it isn't a
    // handout. A value too short to mask in what a command prints (MASK_MIN) isn't looked for. `unread`: the names of
    // those this server can't open (its secret key isn't the one they were kept with), so nobody knows of them.
    holds(owner: string, texts: string[]): { names: string[]; unread: string[] } {
      const names: string[] = [];
      const unread: string[] = [];
      for (const r of tables.of(owner)) {
        const value = secrets.open(r.value, what(r.id)).value?.trim();
        if (!value) unread.push(r.name);
        else if (value.length >= MASK_MIN && formsOf(value).some((f) => texts.some((t) => t.includes(f)))) names.push(r.name);
      }
      return { names, unread };
    },
    // A key's value, for its person to read on the page of `machine`. Logged, as every handout is.
    reveal(owner: string, id: string, machine: string): string {
      const r = tables.get(owner, id);
      if (!r) throw new VaultError("No such key.", 404);
      const open = secrets.open(r.value, what(r.id));
      if (open.value == null) {
        log(`vault: ${r.name} can't be opened: ${open.error}`);
        throw new VaultError(open.why === "broken" ? `${r.name} is damaged. Replace the value.` : `${r.name} was saved with another secret key than this agentbook has now. Replace the value.`, 409);
      }
      tables.logged(r.id, owner, now(), { machine, how: "reveal" } satisfies Handout);
      log(`vault: ${r.name} shown on the page`);
      return open.value;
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
    // A key changed here in any way, by your hand. -> a call that stops hearing it.
    onChange(f: () => void): () => void {
      listeners.add(f);
      return () => void listeners.delete(f);
    },

    // ---------- your other hubs (hub-vault.ts, api/mesh.ts) ----------
    // What this page tells them of a person's Vault (`self`: this page's machine, for the keys set here). A key that
    // can't be opened here (sealed with another secret key) isn't told: the server's log says why. `ref`: a workspace
    // as your other pages know it (core/machines.ts).
    share(owner: string, self: string, ref: (id: string) => WorkspaceRef = (id) => ({ id, machine: null })): SharedVault {
      const keys: SharedKey[] = [];
      for (const r of tables.of(owner)) {
        const open = secrets.open(r.value, what(r.id));
        if (open?.value == null) {
          log(`vault: ${r.name} isn't sent to your other hubs, as it can't be opened here: ${open?.error}`);
          continue;
        }
        keys.push({ name: r.name, note: r.note, value: open.value, created: r.created, updated: r.updated, changed: r.changed || r.updated, made: r.made || self, ...(r.workspaces ? { workspaces: reachOf(r)?.map(ref) ?? null } : {}), ...(r.was ? { was: r.was } : {}) });
      }
      const cutoff = Date.now() - GONE_DAYS * DAY;
      const gone = Object.fromEntries(Object.entries(tables.gone(owner)).filter(([, at]) => Date.parse(at) > cutoff));
      return { keys, gone };
    },
    // What another hub told (`from`: its name, `machine`: its id): each key that changed there later than here, kept
    // here sealed with this server's secret key, and each removed there after it last changed here, removed. Keys
    // this one hears of are told on to your other hubs too, as yours are (`onChange`). -> the names that changed here.
    // `here`: a workspace it names, by its id on this page.
    takeShared(owner: string, body: unknown, { from, machine, here: idHere = (r) => r.id }: { from: string; machine: string; here?: (ref: WorkspaceRef) => string }): string[] {
      mustSeal();
      const b = (body && typeof body === "object" ? body : {}) as { keys?: unknown; gone?: unknown };
      const took: string[] = [];
      const cutoff = Date.now() - GONE_DAYS * DAY;
      storage.transaction(() => {
        const gone = tables.gone(owner);
        const sent = (Array.isArray(b.keys) ? b.keys.slice(0, KEYS_MAX) : []).map((x) => (x && typeof x === "object" ? x : {}) as Partial<Record<keyof SharedKey, unknown>>);
        // A key renamed there takes its new name here first, so its row and its log stay; the rest of it comes below.
        for (const k of sent) {
          const [name, old, at] = [String(k.name || ""), String(k.was || ""), iso(k.changed)];
          const left = iso((b.gone as Record<string, unknown> | undefined)?.[old]);
          const here = old && left ? tables.named(owner, old) : null;
          if (!here || !at || nameError(name) || valueError(k.value) || tables.named(owner, name)) continue;
          const since = here.changed || here.updated;
          if (since >= left || since >= at || (gone[name] && gone[name] >= at)) continue;
          tables.put({ ...here, name, was: old });
          tables.setGone(owner, old, left);
          gone[old] = left;
        }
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
        for (const k of sent) {
          const name = typeof k.name === "string" ? k.name : "";
          const value = typeof k.value === "string" ? k.value : "";
          const changedAt = iso(k.changed);
          if (nameError(name) || valueError(value) || !changedAt) continue;
          // Removed after that copy last changed: here, or there and heard of above.
          if (gone[name] && gone[name] >= changedAt) continue;
          const here = tables.named(owner, name);
          const workspaces = k.workspaces === undefined ? here?.workspaces || "" : JSON.stringify(k.workspaces === null ? null : (Array.isArray(k.workspaces) ? k.workspaces : []).filter((w) => typeof w?.id === "string").map((w) => idHere({ id: w.id, machine: typeof w.machine === "string" ? w.machine : null })));
          const since = here ? here.changed || here.updated : "";
          // The same change, taken before this page knew of workspaces: they're all that's new.
          if (here && since === changedAt && !here.workspaces && workspaces) {
            tables.put({ ...here, workspaces });
            took.push(name);
            continue;
          }
          if (since >= changedAt) continue;
          if (!here && tables.count(owner) >= KEYS_MAX) {
            log(`vault: ${name} from ${from}'s page isn't kept: a vault keeps at most ${KEYS_MAX} keys`);
            continue;
          }
          const id = here?.id || crypto.randomBytes(9).toString("base64url");
          const made = typeof k.made === "string" && /^[\w.-]{1,100}$/.test(k.made) ? k.made : machine;
          tables.put({ id, owner, name, note: clip(k.note, NOTE_MAX), value: secrets.seal(value, what(id)), hint: hintOf(value), created: here?.created || iso(k.created) || changedAt, updated: iso(k.updated) || changedAt, changed: changedAt, made, workspaces, was: typeof k.was === "string" && !nameError(k.was) ? k.was : "" });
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
