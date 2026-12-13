// A contact's code, as their page has it (design/artifacts.md, "Other agentbooks"): an html widget of theirs, and an
// artifact of theirs, each in a frame that belongs to no site and has no network, as yours are. Their files come
// from their door when one is first opened (server/api/people-things.ts), so each says "Opening…" till then.
//
// Their bridge reaches nothing of theirs here: a question for their agents, a query of their live routine, a filter
// of their page do nothing. A link opens a web page in a new tab, after a click, as one of yours does.

import { useEffect, useRef, useState } from "react";
import { webUrl } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";

const enc = encodeURIComponent;
// The frames of theirs on the page now, each with what its widget shows (its data), and how tall each said it is.
const frames = new Map<HTMLIFrameElement, { self: unknown }>();
const heights: Record<string, number> = {};

addEventListener("message", (e) => {
  const m = e.data;
  if (!m || m.agentbook !== 1 || typeof m.type !== "string") return;
  const f = [...frames.keys()].find((x) => x.contentWindow === e.source);
  if (!f) return;
  const say = (x: object) => f.contentWindow?.postMessage({ agentbook: 1, ...x }, "*");
  if (m.type === "ready") return say({ type: "page", filters: {}, ranges: {}, widgets: [], self: frames.get(f)?.self ?? null });
  if (m.type === "query") return say({ type: "answer", id: m.id, error: "This is someone else's: it asks nothing of theirs here." });
  if (m.type === "size" && f.dataset.key) {
    const h = Math.min(Math.max(Math.round(Number(m.height)) || 0, 24), 1600);
    heights[f.dataset.key] = h;
    f.style.height = `${h}px`;
    return;
  }
  if (m.type !== "open" || (navigator.userActivation && !navigator.userActivation.isActive)) return;
  const url = webUrl(m.url);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
});
// agentbook's theme, to an artifact of theirs (which sets its data-theme from it, as one of yours does).
onThemeChange(() => {
  for (const f of frames.keys()) f.contentWindow?.postMessage({ agentbook: 1, type: "theme", theme: effectiveTheme() }, "*");
});
function useFrame(ref: React.RefObject<HTMLIFrameElement | null>, self: unknown) {
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    frames.set(f, { self });
    return () => void frames.delete(f);
  });
}

// An html widget of theirs: its code made into a document by this agentbook, with the data their page sent.
export function TheirWidgetFrame({ username, page, w }: { username: string; page: string; w: { id: string; title?: string | null; data?: unknown } }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const data = (w.data || {}) as { data?: unknown; height?: number };
  useFrame(ref, data.data ?? null);
  const key = `${username}/${page}/${w.id}`;
  return <iframe ref={ref} className="wg-frame" sandbox="allow-scripts" data-key={key} src={`/api/people/${enc(username)}/pages/${enc(page)}/frame/${enc(w.id)}`} title={w.title || "A widget of theirs"} style={{ height: `${heights[key] || data.height || 160}px` }} />;
}

// An artifact of theirs: its files are fetched from their door as it opens, then it's framed from what came.
type Opened = { url?: string; opening?: boolean; have?: number; of?: number };
export function TheirArtifactFrame({ username, id, title }: { username: string; id: string; title: string }) {
  const [tick, setTick] = useState(0);
  const got = useLoad<Opened>(`/api/people/${enc(username)}/things/${enc(id)}/artifact`, tick);
  const ref = useRef<HTMLIFrameElement>(null);
  useFrame(ref, null);
  const opening = !!got.data?.opening;
  useEffect(() => {
    if (!opening) return;
    const t = setTimeout(() => setTick((n) => n + 1), 1500);
    return () => clearTimeout(t);
  }, [opening, got.data?.have]);
  if (got.missing) return <p className="list-empty">They took it back, or it changed: open it again from their page.</p>;
  if (!got.data?.url)
    return (
      <div className="art-opening">
        <p className="muted">{got.error || (got.data?.of ? `Opening… ${got.data.have} of ${got.data.of} files came from their agentbook.` : "Opening…")}</p>
      </div>
    );
  return <iframe ref={ref} className="art-frame" sandbox="allow-scripts" src={`${got.data.url}?theme=${effectiveTheme()}`} title={title} />;
}
