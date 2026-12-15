// What a framed app or block keeps in this browser: its localStorage and sessionStorage (server/frame-store.ts says how
// the frame has them). localStorage is kept here for who's signed in, by what it belongs to (`key`: an app's page, a
// contact's app), in IndexedDB, apart from agentbook's own; sessionStorage, for as long as this tab is open.
//
//   const name = useKept(p.id);                 // undefined until it's read; then the frame's name
//   <iframe name={name} …>                      // as it's made: a frame reads it before its first script
//   onMessage: if (m.type === "store") keep(p.id, m);
import { useEffect, useState } from "react";
import { STORE_BYTES, STORE_NAME } from "../../plugin/shared/frame-store.ts";
import { getApp } from "./store.ts";

type Kept = Record<string, string>;
type Areas = { local: Kept; session: Kept };
type Change = { area: "local" | "session"; key: string | null; value: string | null };

const DB = "agentbook-frames";
const STORE = "kept";
const opened = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
const whose = (key: string) => `${getApp().me?.username || ""}|${key}`;

// What's been read in this tab, with its changes since.
const here = new Map<string, Areas>();
const sizeOf = (k: Kept) => Object.entries(k).reduce((n, [a, b]) => n + a.length + b.length, 0);
function change(kept: Kept, { key, value }: Change) {
  if (key === null) for (const k of Object.keys(kept)) delete kept[k];
  else if (value === null) delete kept[key];
  else Object.defineProperty(kept, key, { value, enumerable: true, configurable: true, writable: true });
}

async function read(id: string): Promise<Areas> {
  const had = here.get(id);
  if (had) return had;
  let local: Kept = {};
  try {
    const db = await opened();
    try {
      local = (await new Promise<Kept | undefined>((resolve, reject) => {
        const q = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      })) || {};
    } finally {
      db.close();
    }
  } catch {} // no IndexedDB here (a private window): this tab's only
  if (!here.has(id)) here.set(id, { local, session: {} });
  return here.get(id)!;
}

// Changes not written yet, by what they're of: written together a moment later, each onto what's kept by then, so two
// tabs with one app open keep each other's.
const waiting = new Map<string, Change[]>();
let soon: ReturnType<typeof setTimeout> | null = null;
async function write() {
  if (soon) clearTimeout(soon);
  soon = null;
  const all = [...waiting];
  waiting.clear();
  if (!all.length) return;
  try {
    const db = await opened();
    const tx = db.transaction(STORE, "readwrite");
    tx.oncomplete = tx.onerror = tx.onabort = () => db.close();
    const s = tx.objectStore(STORE);
    for (const [id, changes] of all) {
      const q = s.get(id);
      q.onsuccess = () => {
        const kept: Kept = q.result || {};
        for (const c of changes) change(kept, c);
        if (sizeOf(kept) > STORE_BYTES) return;
        if (Object.keys(kept).length) s.put(kept, id);
        else s.delete(id);
      };
    }
  } catch {}
}
addEventListener("pagehide", () => void write());

// What a frame says it changed. Nothing it says goes past its own, or past the most it may keep.
export function keep(key: string, m: { area?: unknown; key?: unknown; value?: unknown }) {
  const area = m.area === "local" || m.area === "session" ? m.area : null;
  if (!area || !(m.key === null || typeof m.key === "string") || !(m.value === null || typeof m.value === "string")) return;
  const id = whose(key);
  const c = { area, key: m.key, value: m.value } as Change;
  const a = here.get(id) || { local: {}, session: {} };
  here.set(id, a);
  if (typeof c.key === "string" && typeof c.value === "string" && sizeOf(a[area]) + c.key.length + c.value.length - (Object.hasOwn(a[area], c.key) ? c.key.length + a[area][c.key].length : 0) > STORE_BYTES) return;
  change(a[area], c);
  if (area !== "local") return;
  waiting.set(id, [...(waiting.get(id) || []), c]);
  soon ??= setTimeout(write, 300);
}

// The name a frame is made with, once what it keeps is read: undefined until then.
export const nameFor = (key: string): string | undefined => {
  const a = here.get(whose(key));
  return a && STORE_NAME + JSON.stringify(a);
};
export const readKept = (key: string): Promise<string> => read(whose(key)).then(() => nameFor(key)!);
export function useKept(key: string): string | undefined {
  const [, ready] = useState("");
  useEffect(() => {
    let off = false;
    void read(whose(key)).then(() => !off && ready(key));
    return () => void (off = true);
  }, [key]);
  return nameFor(key);
}
