// An artifact's files, a doc's and a group's, on every page of yours that has the record. A record travels page to page
// (./records.ts) and names its files by their sha256; their bytes are blobs on the page it was written on. This page
// asks your other pages for the ones it lacks and keeps them as its own:
//
// - Soon after a record that names them comes, and for everything here as this page starts, links to another machine
//   or hears from one again: so an artifact opens here with its machine off, and stays whole once that's unlinked.
// - At once when someone opens one whose bytes haven't come yet (bring, in api/artifacts.ts, api/note-files.ts and
//   api/groups.ts).
//
// Its own machine's page is asked first, then the others. A page gives bytes only to another machine of yours linked to
// it, and only those a record that goes to that machine names: a hub's gets all, a spoke's its own machine's.

import { sha256 } from "../plugin/shared/hash.ts";
import { BYTES_PATH } from "../plugin/shared/mesh-link.ts";
import { meshChanged, type PeerRow } from "../plugin/shared/storage/peers.ts";
import type { ArtifactFiles, Group, Note, Page } from "../plugin/shared/types.ts";
import { accounts, blobs, log, state, store } from "./core/state.ts";
import { machineName, ownMachine, recordMachine } from "./core/machines.ts";
import { pageOwner } from "./core/may.ts";

const AT_ONCE = 4;
const SOON_MS = Number(process.env.AGENTBOOK_RECORDS_SOON_MS || 2000);
const AGAIN_MS = 5 * 60e3;

interface Deps {
  // Your other machines' pages, linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // Whether a machine is a hub, as the list this page's machine keeps says.
  isHub: (machine: string) => boolean;
  // Whether a machine is on, as this page hears from it.
  online: (name: string) => boolean;
  // A page's files came: what's known by them (search) is looked at again. A group's record or files did: its folder is
  // made the same.
  came: (kind: Kind, id: string) => void;
}
const KINDS = ["pages", "notes", "groups"] as const;
type Kind = (typeof KINDS)[number];
type Rec = Pick<Page, "machine" | "owner"> | Pick<Note, "machine" | "owner"> | Pick<Group, "machine" | "owner">;
type Named = { sha: string; size: number };
// The machines whose pages gave nothing when asked, and why, after the machine's name. They're asked for no more of the
// same files. One that answers but lacks a file isn't in it.
type Went = Map<string, string>;
const OFFLINE = "is offline.";
const SILENT = "didn't answer.";

let deps: Deps | null = null;

// ---------- giving them ----------
// The bytes another machine's page asks for, when a record that goes there names them. -> them, or null.
export function bytesFor(machine: string, sha: string): Buffer | null {
  const goes = (r: Rec | undefined) => !!r && (!!deps?.isHub(machine) || recordMachine(r) === machine);
  const names = (files: Record<string, Named> | null | undefined) => Object.values(files || {}).some((f) => f.sha === sha);
  const named =
    Object.values(state.pages).some((p) => (names(p.files) || p.rows?.sha === sha) && goes(p)) ||
    Object.values(state.notes).some((n) => names(n.files) && goes(n)) ||
    state.page_versions.some((v) => (names(v.snapshot.files) || v.snapshot.rows?.sha === sha) && goes(state.pages[v.page])) ||
    state.group_files.some((v) => v.sha === sha && goes(state.groups[v.group]));
  return named ? blobs.read(sha) : null;
}

// ---------- asking for them ----------
const coming = new Map<string, { done: Promise<boolean>; went: Went }>();
async function ask(r: Rec, f: Named, rows: PeerRow[], went: Went): Promise<boolean> {
  for (const row of rows) {
    if (went.has(row.machine!)) continue;
    let buf: Buffer;
    try {
      const a = await deps!.fetch(row, BYTES_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sha: f.sha }), signal: AbortSignal.timeout(30e3 + Math.round((Number(f.size) || 0) / 100)) });
      if (!a.ok) {
        const said = (await a.json().catch(() => null)) as { lacks?: boolean } | null;
        // An agentbook from before pages asked each other for files has no such endpoint.
        if (!said?.lacks) went.set(row.machine!, a.status === 404 ? "has an older agentbook." : `answered ${a.status}.`);
        continue;
      }
      buf = Buffer.from(await a.arrayBuffer());
    } catch {
      went.set(row.machine!, deps!.online(row.name) ? SILENT : OFFLINE);
      continue;
    }
    if (sha256(buf) !== f.sha) continue;
    // Its owner's, and that machine's: they go with what it sent when this page drops it (blobs.forgetDevices).
    blobs.put(buf, pageOwner(r), accounts.deviceFor({ name: row.name })?.id || null);
    return true;
  }
  return false;
}
// The bytes of `files` (of the page or doc `r`) this page lacks, brought here. -> null once they're all here, else why
// not, in words.
export async function bring(r: Rec, files: Named[], went: Went = new Map()): Promise<string | null> {
  const lacks = [...new Map(files.filter((f) => !blobs.has(f.sha)).map((f) => [f.sha, f])).values()];
  if (!lacks.length) return null;
  const m = recordMachine(r);
  const rows = (deps?.peers() || []).filter((p) => p.site && p.key && p.machine).sort((a, b) => Number(b.machine === m) - Number(a.machine === m));
  const next = lacks.values();
  let left = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, lacks.length) }, async () => {
      for (const f of next) {
        let one = coming.get(f.sha);
        if (!one) coming.set(f.sha, (one = { went, done: ask(r, f, rows, went).finally(() => coming.delete(f.sha)) }));
        if ((await one.done) || blobs.has(f.sha)) continue;
        left++;
        for (const [machine, why] of one.went) went.set(machine, why);
      }
    }),
  );
  if (!left) return null;
  // The record's own machine, if it didn't give them; else another that may have them (a group's files come from any).
  const silent = [m, ...went.keys()].find((x) => !!x && went.has(x) && !!machineName(x));
  if (silent) return `${machineName(silent)} ${went.get(silent)}`;
  const on = m === ownMachine() ? null : machineName(m);
  return `${left === 1 ? "a file is" : `${left} files are`} missing${on ? ` on ${on}` : ""}.`;
}

// ---------- ahead of time ----------
const due = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let filling = false;
function soon(ms: number) {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void fill();
  }, ms);
  timer.unref?.();
}
// Every file a record here names, its kept versions' too, that this page lacks: each once.
function lackedBy(kind: Kind, id: string): Named[] {
  if (kind === "groups") return [...new Map(state.group_files.filter((v) => v.group === id && v.sha && !blobs.has(v.sha)).map((v) => [v.sha, v])).values()];
  const versions = kind === "pages" ? state.page_versions.filter((v) => v.page === id).map((v) => v.snapshot.files) : [];
  const named = new Map<string, Named>();
  for (const files of [state[kind][id]?.files, ...versions] as (ArtifactFiles | null | undefined)[]) for (const f of Object.values(files || {})) named.set(f.sha, f);
  return [...named.values()].filter((f) => !blobs.has(f.sha));
}
async function fill() {
  if (filling) return;
  filling = true;
  const went: Went = new Map();
  const left: string[] = [];
  let n = 0;
  try {
    for (const key of due) {
      due.delete(key);
      const [kind, id] = key.split("\0") as [Kind, string];
      const r = state[kind][id];
      if (!r) continue;
      const lacked = lackedBy(kind, id);
      if (lacked.length && (await bring(r, lacked, went))) left.push(key);
      const got = lacked.filter((f) => blobs.has(f.sha)).length;
      if (got || kind === "groups") deps!.came(kind, id);
      n += got;
    }
  } catch (e) {
    log(`files: couldn't keep one from another machine: ${e.message}`);
  } finally {
    filling = false;
  }
  if (n) log(`files: got ${n} of artifacts, docs and groups from your other machines`);
  // One that didn't answer is asked again later; one that lacks them too, as it next says hello.
  if (left.length && [...went.values()].some((x) => x === OFFLINE || x === SILENT)) {
    for (const key of left) due.add(key);
    soon(AGAIN_MS);
  } else if (due.size) soon(SOON_MS);
}
function all(ms = SOON_MS) {
  for (const kind of KINDS) for (const id of Object.keys(state[kind])) due.add(`${kind}\0${id}`);
  if (timer) clearTimeout(timer);
  timer = null;
  soon(ms);
}
export function startPageBytes(d: Deps): void {
  deps = d;
  store.onChange((op) => {
    if (op.t !== "record.put" || !(KINDS as readonly string[]).includes(op.kind)) return;
    due.add(`${op.kind}\0${op.id}`);
    soon(SOON_MS);
  });
  setTimeout(() => all(0), 5000).unref();
  meshChanged.on("changed", () => all());
  meshChanged.on("hello", () => all());
}
