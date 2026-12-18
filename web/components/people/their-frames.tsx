// A contact's code, as their page has it (design/artifacts.md, "Other agentbooks"): an html widget of theirs, and an
// artifact of theirs, each in a frame that belongs to no site and has no network, as yours are. Their files come
// from their agentbook when one is first opened (server/api/people-things.ts), so each says "Opening…" till then.
//
// Their bridge reaches nothing of theirs here: a question for their agents, a query of their live routine, a filter
// of their page do nothing. A link opens a web page in a new tab, after a click, as one of yours does.

import { useEffect, useRef, useState } from "react";
import { useLoad } from "../../lib/hooks.ts";
import { effectiveTheme } from "../../lib/theme.ts";
import { useKept } from "../../lib/frame-store.ts";
import { answerFrame, heightOf, liveFrame, tellFrame, themed } from "../../lib/live-frames.ts";

const enc = encodeURIComponent;
const NOT_YOURS = "This is someone else's: it asks nothing of theirs here.";
// An html widget of theirs: its code made into a document by this agentbook, with the data their page sent. What you set
// in it is for yourself, while it's open.
export function TheirWidgetFrame({ username, page, w }: { username: string; page: string; w: { id: string; title?: string | null; data?: unknown } }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const data = (w.data || {}) as { data?: unknown; height?: number };
  const self = useRef<unknown>(null);
  self.current = data.data ?? null;
  const key = `${username}/${page}/${w.id}`;
  const page_ = () => ({ type: "page", filters: {}, ranges: {}, widgets: [] as unknown[], self: self.current });
  const [made] = useState(() => ({ src: themed(`/api/people/${enc(username)}/pages/${enc(page)}/frame/${enc(w.id)}`), height: heightOf(key, data.height || 160) }));
  useEffect(
    () =>
      liveFrame(ref.current!, {
        key,
        hear: (m, f) => {
          if (m.type === "ready") tellFrame(f, page_());
          if (m.type === "query") answerFrame(f, m, { error: NOT_YOURS });
        },
      }),
    [],
  );
  // A connector's panel with newer numbers.
  const said = JSON.stringify(data.data ?? null);
  useEffect(() => {
    if (ref.current) tellFrame(ref.current, page_());
  }, [said]);
  return <iframe ref={ref} className="wg-frame" sandbox="allow-scripts" src={made.src} title={w.title || "A widget of theirs"} style={{ height: `${made.height}px` }} />;
}

// An artifact of theirs: its files are fetched from their agentbook as it opens, then it's framed from what came.
type Opened = { url?: string; opening?: boolean; have?: number; of?: number };
export function TheirArtifactFrame({ username, id, title }: { username: string; id: string; title: string }) {
  const [tick, setTick] = useState(0);
  const got = useLoad<Opened>(`/api/people/${enc(username)}/things/${enc(id)}/artifact`, tick);
  const ref = useRef<HTMLIFrameElement>(null);
  const opening = !!got.data?.opening;
  useEffect(() => {
    if (!opening) return;
    const t = setTimeout(() => setTick((n) => n + 1), 1500);
    return () => clearTimeout(t);
  }, [opening, got.data?.have]);
  // What it keeps in your browser, as it was when its frame was made.
  const kept = useKept(`${username}/${id}`);
  const name = useRef(kept);
  name.current ??= kept;
  // Nor does an app of theirs keep or know anything here (claude.use, server/app-bridge.ts): each ability is null.
  useEffect(() => {
    if (!ref.current) return;
    return liveFrame(ref.current, {
      key: `${username}/${id}`,
      stores: true,
      hear: (m, f) => {
        if (m.type === "query") answerFrame(f, m, { error: NOT_YOURS });
        if (m.type === "use") tellFrame(f, { type: "used", id: m.id, ...(m.op === "use" ? { value: null } : { error: { code: "not_granted", message: "This is someone else's app." } }) });
      },
    });
  }, [got.data?.url, kept === undefined]);
  if (got.missing) return <p className="list-empty">They took it back, or it changed: open it again from their page.</p>;
  if (!got.data?.url || kept === undefined)
    return (
      <div className="art-opening">
        <p className="muted">{got.error || (got.data?.of ? `Opening… ${got.data.have} of ${got.data.of} files came from their agentbook.` : "Opening…")}</p>
      </div>
    );
  return <iframe ref={ref} className="art-frame" name={name.current} sandbox="allow-scripts" src={`${got.data.url}?theme=${effectiveTheme()}`} title={title} />;
}
