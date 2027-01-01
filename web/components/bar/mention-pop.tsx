// The @ list of a message box (MsgBox): what it can name, just above the box (below it when there's no room), in
// one .mention-pop on the page's body, or in what the box is in that holds its pops (`data-pops`: Chrome's side panel,
// where the app's styles reach only there; a dialog, which covers the page's body). Its rows are lib/mentions.tsx's
// mentionRows; the box keeps which is picked and its keys (↑ ↓ move, Enter or Tab picks, Esc closes). Ported from the old
// page's mentionDraw.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { isAgentPick, mentionKey, namedStyle, NamedRow } from "../../lib/mentions.tsx";
import type { MentionRow } from "../../lib/mentions.tsx";
import { follow, putByBox } from "../../lib/screen.ts";

export interface MentionPopProps {
  // The box it's for, which it sits by.
  box: HTMLElement;
  // What's typed after the @, its rows, and the one picked.
  q: string;
  loading: boolean;
  rows: MentionRow[];
  sel: number;
  // The box's page, and whether it can name groups and tasks (canLink).
  here: string | null;
  links: boolean;
  onPick: (i: number) => void;
}

// The list. A click on a row picks it; pressing on it doesn't take the box's cursor away.
export function MentionPop({ box, q, loading, rows, sel, here, links, onPick }: MentionPopProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pagesH = here ? "Widgets and artifacts" : "Artifacts";
  // By the box, or the .text-box it's in.
  const place = useCallback(() => {
    if (ref.current) putByBox(ref.current, box.closest<HTMLElement>(".text-box") || box, 320);
  }, [box]);
  useLayoutEffect(place);
  // The picked row comes into view as the pick or the words change, not on each draw: the box draws again with every
  // live update, which would take a list you scrolled back to its top.
  useLayoutEffect(() => {
    ref.current?.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
  }, [sel, q]);
  useEffect(() => follow(() => ref.current, place), [place]);

  const sectionOf = (x: MentionRow | undefined): string => {
    if (!x) return "pages";
    if (isAgentPick(x)) return x.bare ? "bare" : x.kind;
    if (x.flow) return "flows";
    if (x.agent) return x.asks ? "ask-agent" : "ctx-agent";
    if (x.person) return "people";
    if (x.thread) return x.asks ? "ask-thread" : "ctx-thread";
    return "pages";
  };
  const parentName = rows.find(isAgentPick)?.parent || null;
  const headingOf = (sec: string): string => {
    if (sec === "in") return parentName ? `In ${parentName}` : "In this thread";
    if (sec === "bring") return parentName ? `Bring into ${parentName}` : "Bring into this thread";
    if (sec === "bare" || sec === "ask-agent") return "Agents";
    if (sec === "ask-thread") return "Running threads";
    if (sec === "mention") return "Presets";
    if (sec === "flows") return "Flows";
    if (sec === "join") return parentName ? `Bring a running thread into ${parentName}` : "Bring a running thread in as a guest";
    if (sec === "ctx-agent") return "Agents (as context)";
    if (sec === "people") return "Your contacts";
    if (sec === "ctx-thread") return "Threads (as context)";
    return links ? `${pagesH}, groups, tasks and workspaces` : `${pagesH} and workspaces`;
  };
  const firstSec = sectionOf(rows[0]);
  const hasSections = firstSec !== "pages" || rows.some((r) => sectionOf(r) !== "pages");
  let group: string | null = hasSections ? null : "pages";
  const row = (x: MentionRow, i: number) => {
    const was = group;
    group = sectionOf(x);
    const note = group === "bring" && isAgentPick(x) && x.preset ? <span className="mp-h-note">your presets, last used first</span> : null;
    const head = group === was ? null : (
      <p className="mp-h mp-h--in">
        {headingOf(group)}
        {note}
      </p>
    );
    return (
      <Fragment key={mentionKey(x)}>
        {head}
        <button className={`mp-row${i === sel ? " is-on" : ""}`} type="button" role="option" id={`mp-${i}`} aria-selected={i === sel} style={namedStyle(x)} onClick={() => onPick(i)}>
          <NamedRow x={x} here={here} q={q} />
        </button>
      </Fragment>
    );
  };
  return createPortal(
    <div className="mention-pop" role="listbox" id="mention-pop" ref={ref} onMouseDown={(e) => e.preventDefault()}>
      {q ? <div className="mp-h">Matching “{q}”</div> : hasSections ? null : <div className="mp-h">{pagesH}</div>}
      <div className="mp-rows">{rows.length ? rows.map(row) : <p className="mp-none">{loading ? "Searching…" : "No match."}</p>}</div>
      <div className="mp-keys">
        <span>↑↓ move</span>
        <span>Enter or Tab picks</span>
        <span>Esc closes</span>
      </div>
    </div>,
    box.closest("[data-pops], dialog") || document.body,
  );
}
