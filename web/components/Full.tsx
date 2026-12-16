// An artifact's head in full screen (lib/full.ts): its icon and name, what a dashboard says of its sources (it puts that
// here itself, in `fullEnd`), and the way out. And the button that goes there.
import { setChrome } from "../lib/chrome.ts";
import { setFull } from "../lib/full.ts";
import { useApp } from "../lib/store.ts";
import type { Route } from "../lib/types.ts";
import { ThingFace } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";
import { useNote } from "./notes/store.ts";

const keepEnd = (el: HTMLDivElement | null) => setChrome({ fullEnd: el });
export function FullHead({ r }: { r: Route }) {
  const page = useApp((s) => (r.name === "page" ? (s.data?.pages || []).find((p) => p.id === r.id) : null));
  const row = useApp((s) => (r.name === "note" ? (s.data?.notes || []).find((n) => n.id === r.id) : null));
  // A doc's name as it's typed.
  const typed = useNote((s) => (r.name === "note" && s.note?.id === r.id ? s.title : null));
  const of = page || row;
  return (
    <header className="full-head">
      {of ? <ThingFace kind={page ? "page" : "note"} of={of} className="full-face" /> : null}
      <b className="full-t">{typed || of?.title || ""}</b>
      {r.tab === "at" && r.v ? <span className="full-v">v{r.v}</span> : null}
      <div className="full-end" ref={keepEnd} />
      <button className="icon-btn full-x" type="button" aria-label="Exit full screen" title="Exit full screen (Esc)" onClick={() => setFull(false)}>
        <Icon name="restore" />
      </button>
    </header>
  );
}
export function FullBtn({ className = "btn btn--sm", words = true }: { className?: string; words?: boolean }) {
  return (
    <button className={className} type="button" data-full aria-label="Full screen" title="Full screen" onClick={() => setFull(true)}>
      <Icon name="maximize" />
      {words ? <span>Full screen</span> : null}
    </button>
  );
}
