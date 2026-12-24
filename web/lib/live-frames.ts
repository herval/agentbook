// The live blocks on the screen (server/live-block.ts): a page's html widgets, a dashboard's html panels, a doc's figures
// and a contact's widgets, each in a sandboxed frame. This hears what each says and tells it what's new; what's
// particular to where it is (a page's filters, a doc's comments) is what it's put here with.
//
// - Its size, agentbook's theme, and a link it opens after a click.
// - Its localStorage, kept in this browser (frame-store.ts).
// - Its state, what readers set in it, kept on its page or doc: sent as it changes, the latest of several together, and
//   told to it when it's changed elsewhere. Someone who may not keep it moves it for themselves.
import { isRelicMessage } from "../../plugin/shared/relic.ts";
import { keep } from "./frame-store.ts";
import { openWeb } from "./links.ts";
import { effectiveTheme, onThemeChange } from "./theme.ts";
import type { PageType } from "../../plugin/shared/artifact-type.ts";

export type Said = { type?: string; id?: unknown; area?: unknown; key?: unknown; value?: unknown; [k: string]: unknown };
export interface LiveFrame {
  // What it's called here: its height and what it keeps in this browser go by it. `stores`: whether it keeps anything.
  key: string;
  stores?: boolean;
  // Its state as it's kept now, and where it's kept: none for someone who only sees it.
  state?: () => { v: unknown; at: string } | undefined;
  stateUrl?: string | null;
  // How tall it is now.
  size?: (height: number) => void;
  // The rest of what it says: ready, query, leaving, and after a click, ask and filter.
  hear?: (m: Said, f: HTMLIFrameElement) => void;
}

const frames = new Map<HTMLIFrameElement, LiveFrame>();
export const liveFrames = () => frames.keys();
const say = (f: HTMLIFrameElement, m: object) => f.contentWindow?.postMessage({ relic: 1, agentbook: 1, ...m }, "*");
export { say as tellFrame };

// Native editors draw their own toolbars, and dashboard layouts can use the app's
// panel defaults. Update both without navigating the frame or interrupting edits.
export function frameTheme(f: HTMLIFrameElement) {
  const edition = f.hasAttribute("data-editor") ? document.documentElement.dataset.edition ?? "original" : undefined;
  say(f, { type: "theme", theme: effectiveTheme(), ...(edition && { edition }) });
}
export function editorProps(kind: PageType) {
  if (kind !== "sheet" && kind !== "whiteboard" && kind !== "slides" && kind !== "dashboard" && kind !== "design system") return {};
  return { "data-editor": kind, onLoad: (e: { currentTarget: HTMLIFrameElement }) => frameTheme(e.currentTarget) };
}

export const answerFrame = (f: HTMLIFrameElement, m: Said, x: { data?: unknown; error?: string; [k: string]: unknown }) => say(f, { type: "answer", id: m.id, ...x });

// How tall each last said it is, so one drawn again opens at that height.
const heights = new Map<string, number>();
export const heightOf = (key: string, or: number) => heights.get(key) || or;
// The address a block's document is at, in agentbook's theme.
export const themed = (src: string) => `${src}${src.includes("?") ? "&" : "?"}theme=${effectiveTheme()}`;

// A frame on the screen, until what this gives back is called.
export function liveFrame(f: HTMLIFrameElement, it: LiveFrame): () => void {
  const was = frames.get(f);
  frames.set(f, it);
  if (!was) told.set(f, it.state?.()?.at || "");
  return () => {
    if (frames.get(f) === it) frames.delete(f);
  };
}

/* ---------- its state ---------- */

// When the state each frame has was set, and the last one it set itself: what comes later than that is news to it.
const told = new WeakMap<HTMLIFrameElement, string>();
const mine = new WeakMap<HTMLIFrameElement, string>();
interface Sending {
  busy: boolean;
  next: { m: Said; url: string; f: HTMLIFrameElement } | null;
}
const sending = new WeakMap<HTMLIFrameElement, Sending>();
const all = new Set<Sending>();
const BETWEEN_MS = 700;
const send = (url: string, state: unknown, keepalive = false) => fetch(url, { method: "POST", keepalive, headers: { "content-type": "application/json" }, body: JSON.stringify({ state: state ?? null }) });
async function setState(f: HTMLIFrameElement, it: LiveFrame, m: Said) {
  if (!it.stateUrl) return answerFrame(f, m, { data: { kept: false } });
  const s = sending.get(f) || { busy: false, next: null };
  sending.set(f, s);
  // One it changed again before it went: the later one goes.
  if (s.next) answerFrame(f, s.next.m, { data: { kept: true } });
  s.next = { m, url: it.stateUrl, f };
  if (s.busy) return;
  s.busy = true;
  all.add(s);
  while (s.next) {
    const { m, url } = s.next;
    s.next = null;
    const r = await send(url, m.state).then(async (x) => ({ ok: x.ok, ...((await x.json().catch(() => null)) || {}) })).catch(() => ({ ok: false, error: "agentbook can't be reached." })) as { ok: boolean; kept?: boolean; at?: string; error?: string };
    if (r.at) mine.set(f, r.at);
    answerFrame(f, m, r.ok ? { data: { kept: !!r.kept } } : { error: r.error || "It wasn't kept." });
    await new Promise((done) => setTimeout(done, BETWEEN_MS));
  }
  s.busy = false;
  all.delete(s);
  tellStates();
}
// Leaving: what's not sent yet goes anyway.
addEventListener("pagehide", () => {
  for (const s of all) if (s.next) void send(s.next.url, s.next.m.state, true);
});
// Each frame hears its state when someone else set it: later than the last it set itself, and not while it's changing it.
export function tellStates() {
  for (const [f, it] of frames) {
    if (!it.state || sending.get(f)?.busy) continue;
    const now = it.state();
    const at = now?.at || "";
    if (at === told.get(f)) continue;
    if (at && at < (mine.get(f) || "")) continue;
    told.set(f, at);
    if (at !== mine.get(f)) say(f, { type: "state", state: now?.v ?? null });
  }
}

/* ---------- what they say ---------- */

addEventListener("message", (e) => {
  const m = e.data as Said & { agentbook?: number };
  if (!isRelicMessage(m) || typeof m.type !== "string") return;
  const f = [...frames.keys()].find((x) => x.contentWindow === e.source);
  if (!f) return;
  const it = frames.get(f)!;
  if (m.type === "size") {
    const h = Math.min(Math.max(Math.round(Number(m.height)) || 0, 24), 8000);
    heights.set(it.key, h);
    f.style.height = `${h}px`;
    return it.size?.(h);
  }
  if (m.type === "store") return it.stores ? keep(it.key, m) : undefined;
  if (m.type === "state") return void setState(f, it, m);
  // A link, a question and a filter only from a click in it.
  const asks = m.type === "open" || m.type === "ask" || m.type === "filter";
  if (asks && navigator.userActivation && !navigator.userActivation.isActive) return;
  if (m.type === "open") return openWeb(m.url);
  it.hear?.(m, f);
});
onThemeChange(() => {
  for (const f of frames.keys()) frameTheme(f);
});
