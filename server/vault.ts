// Vault (design/vault.md): each person's named keys, for their agents to run commands with. A value is sealed on its
// own with the server's secret key (secrets.ts, `vault:<id>`), shown once as it's typed and never again: the page sees
// its name, its note and a hint (sk_live_••••a9F2), and a command gets it through `agentbook-cli vault run`, which asks
// for it here (server/api/cli.ts, `vault/get`) for the thread it runs in. Every handout is logged, kept 90 days.
//
// Who gets a key: every agent of its person's on their hubs (step 1 of the design). Not a spoke, nor a cloud machine
// (they're the boxes you trust less, and get a key only when it's ticked for them: later), and never another person.
// The routes say which machine asks; this says what it may have.

import crypto from "node:crypto";
import type { Storage } from "../plugin/shared/storage.ts";
import type { Secrets } from "./secrets.ts";
import { VaultTables } from "./storage/vault.ts";
import type { VaultRow } from "./storage/vault.ts";
import { KEYS_MAX, MASK_MIN, NOTE_MAX, hintOf, markOf, nameError, parseEnv, valueError } from "../plugin/shared/vault.ts";

export const LOG_DAYS = 90;
const DAY = 86400e3;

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
    const row: VaultRow = { id, owner, name, note: note === undefined ? was?.note || "" : clip(note, NOTE_MAX), value: secrets.seal(value, what(id)), hint: hintOf(value), created: was?.created || at, updated: at };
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
      return out;
    },
    replace(owner: string, id: string, value: unknown): KeyView {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      const row = put(owner, was.name, typeof value === "string" ? value : "", undefined, true);
      log(`vault: ${row.name} replaced`);
      return view(row, tables.lastOf(owner));
    },
    note(owner: string, id: string, note: unknown): KeyView {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      tables.put({ ...was, note: clip(note, NOTE_MAX) });
      return view(tables.get(owner, id), tables.lastOf(owner));
    },
    remove(owner: string, id: string): string {
      const was = tables.get(owner, id);
      if (!was) throw new VaultError("No such key.", 404);
      tables.remove(owner, id);
      log(`vault: ${was.name} removed`);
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
    // The log past 90 days, gone.
    prune(at = Date.now()) {
      tables.prune(new Date(at - LOG_DAYS * DAY).toISOString());
    },
  };
  vault.prune();
  setInterval(() => vault.prune(), DAY).unref();
  return vault;
}
