import { kb } from "./format.ts";
import { askPasskeyFor } from "./passkey-ask.ts";
import { sessionEnd, signCommand, Unapproved } from "./passkeys.ts";
import { go, passkeysHref } from "./route.ts";
import { inBrowser, onComputer, shell } from "./shell.ts";
import { getApp } from "./store.ts";
import { signedOut } from "./session.ts";
import { errorLine } from "./start-error.ts";
import { toast, toastAlso } from "./toast.ts";

export type { Reply, Said } from "../../plugin/shared/api.ts";
import { BODY_MAX, queryUrl } from "../../plugin/shared/api.ts";
import type { LiveWatchRequest, QueryInput, QueryPath, QueryResponse, Reply, Said } from "../../plugin/shared/api.ts";

// A GET's answer, or null when it failed (a 401 also signs the page out).
export async function getJSON<T = unknown>(url: string, opts?: RequestInit): Promise<T | null> {
  const res = await fetch(url, opts);
  if (res.status === 401) signedOut();
  return res.ok ? res.json() : null;
}

// Queries use one contract for their path, parameters and answer on both sides.
export function query<P extends QueryPath>(path: P, input: QueryInput<P>, opts?: RequestInit): Promise<QueryResponse<P> | null> {
  return getJSON<QueryResponse<P>>(queryUrl(path, input), opts);
}

// Leaving a screen drops its watch without blocking navigation or showing a toast.
export function dropWatch(body: LiveWatchRequest): void {
  void fetch("/api/live/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
}

// Why nothing was signed, with the way on: to your passkeys, or for the app's own key to that key, in a browser on a
// computer.
function unsigned(e: Error) {
  const username = getApp().me?.username;
  if (!username) return toast(e.message);
  if (!(e instanceof Unapproved)) return toast(e.message, { label: "Manage passkeys", run: () => go(passkeysHref(username)) });
  const at = passkeysHref(username, shell().key);
  if (onComputer()) toast(e.message, { label: "Approve in browser", run: () => inBrowser(at) });
  else toast(e.message, { label: "Approve", run: () => go(at) });
}

// What the server answers, as `T` says of the route (`Said`, what most say, when it's not given). A failure says why
// in a toast, unless `quiet` (a form that shows it itself); a passkey that wouldn't sign says so in one either way.
export async function post<T extends object = Said>(url: string, body?: object, opts?: { quiet?: boolean }): Promise<Reply<T & Said>>;
export async function post(url: string, body?: object, { quiet = false }: { quiet?: boolean } = {}): Promise<Reply> {
  let res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  let data: Said = await res.json().catch(() => ({}));
  // A machine of yours that keeps your passkeys takes this only signed: the server says what to sign, and it goes
  // again, with your passkey's signature.
  if (res.status === 428 && data.sign) {
    let sig;
    try {
      sig = await signCommand(data.sign, data.keys, data.session, data.signs_for);
    } catch (e) {
      unsigned(e);
      return { ok: false, data: { error: e.message, passkey: true } };
    }
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...(body || {}), signed: { envelope: data.sign, sig } }) });
    data = await res.json().catch(() => ({}));
    // A machine that wouldn't take this browser's key (its clock says it ran out, say): the next one asks your passkey.
    if (!res.ok && sig.session && /browser's key/.test(data.error || "")) sessionEnd();
  }
  if (res.status === 401) signedOut();
  // Agents that named put on what it was said on (the server's api/agents-on.ts), after what the caller says.
  if (data.added_agents?.length) setTimeout(() => toastAlso(data.added_agents.join(" ")), 0);
  // One that didn't go as you have no passkey on this page to sign it with asks you to make one.
  else if (!res.ok && !(data.needs_passkey && askPasskeyFor(data.needs_passkey)) && !quiet) toast(data.error ? errorLine(data.error) : `agentbook answered HTTP ${res.status}.`);
  return { ok: res.ok, data };
}

// Upload a box's attached files as drafts; the message or post they go with picks them up.
// `machine`: for a new post on another machine, its files go there.
export async function sendStaged(files: File[], post: string | null, machine?: string): Promise<string[]> {
  const ids = [];
  for (const f of files) {
    const q = new URLSearchParams({ name: f.name || "pasted.png", draft: "1", ...(post ? { post } : {}), ...(machine ? { machine } : {}) });
    const res = await fetch(`/api/upload?${q}`, { method: "POST", body: f });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Couldn't upload ${f.name}`);
    ids.push(body.id);
  }
  return ids;
}

// Upload a file somewhere (`params` say where); a machine that keeps your passkeys gets it once you sign.
export async function upload(file: File, params: Record<string, string>): Promise<void> {
  const q = new URLSearchParams({ name: file.name || "pasted.png", ...params });
  const res = await fetch(`/api/upload?${q}`, { method: "POST", body: file });
  const body = await res.json().catch(() => ({}));
  if (res.status === 428 && body.sign && body.send) {
    try {
      await post(body.send, { signed: { envelope: body.sign, sig: await signCommand(body.sign, body.keys, body.session, body.signs_for) } });
    } catch (e) {
      unsigned(e);
    }
    return;
  }
  if (!res.ok) toast(body.error || "Upload failed");
}

// The ones small enough to send. One that isn't is refused here, with its size: sent, it would leave the box and never
// arrive, with no answer to say so.
export function fitting(files: File[]): File[] {
  const over = files.filter((f) => f.size > BODY_MAX);
  if (over.length) toast(`Couldn't attach ${over.map((f) => `${f.name} (${kb(f.size)})`).join(" and ")}: the limit is ${BODY_MAX / 1048576} MB.`);
  return files.filter((f) => f.size <= BODY_MAX);
}

export function pickFile(cb: (f: File) => void, accept?: string): void;
export function pickFile(cb: (f: File[]) => void, multiple: true, accept?: string): void;
export function pickFile(cb: ((f: File) => void) | ((f: File[]) => void), a?: string | boolean, b = ""): void {
  const multiple = a === true;
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = multiple;
  input.accept = typeof a === "string" ? a : b;
  input.addEventListener("change", () => {
    const files = fitting([...input.files]);
    if (files.length) multiple ? (cb as (f: File[]) => void)(files) : (cb as (f: File) => void)(files[0]);
  });
  openPicker(input);
}

// Open a file input's picker. The input is on no page, and Safari's engine (agentbook for Mac and iPhone too) frees one
// nothing holds while its picker is still open: a file you took a few seconds to find, or a video iOS had to compress
// first, then came back to nobody. So it's held here until you've chosen, or closed the picker.
let picker: HTMLInputElement | null = null;
export const picking = () => !!picker;
export function openPicker(input: HTMLInputElement) {
  const done = () => void (picker === input && (picker = null));
  input.addEventListener("change", done);
  input.addEventListener("cancel", done);
  picker = input;
  input.click();
}

// One request at a time per kind: asking again while one runs queues exactly one more.
export function loader(fn: () => Promise<unknown>): () => Promise<unknown> {
  let running: Promise<unknown> | null = null;
  let again = false;
  return async function run() {
    if (running) return void (again = true);
    running = fn().finally(() => {
      running = null;
      if (again) {
        again = false;
        run();
      }
    });
    return running;
  };
}
