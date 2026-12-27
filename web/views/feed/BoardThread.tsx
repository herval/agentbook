// The thread a card of the board opens (Board.tsx), over the board: who and where, the groups, tasks and pages it's on
// (with + to add or remove one), its pull requests as the Workbench's About lists them, its conversation as the
// Workbench has it, and the box to write to it. Its page, with its changes, files and terminal, is a click away.
// It's in the address (#/?open=<thread>), so Back shuts it and a reload brings it back; while the board shows, a
// thread's address (⌘K, the bell, a link in the conversation) opens here too (route.ts followHash). ✕, Esc or a click
// beside it shuts it, and what you were writing is kept, as any box's is (hooks.ts useDraft).
// `sheet`: the one a row of Compact opens on a phone (CompactOpen), the same in a sheet from the bottom edge, as a page's
// threads are there. Its head is there at once, from its row, while its conversation loads.
// Not a <dialog>: its box's menus, the @ list and the toasts are drawn over the page, and a dialog would cover them.
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { inCloud, threadLabelled, whereWords } from "../../lib/agents.ts";
import { hueVars, isTalkId } from "../../lib/format.ts";
import { replaceHash, threadHref, threadPageHref } from "../../lib/route.ts";
import { getApp, useThreadRecord } from "../../lib/store.ts";
import { useOpenThread } from "../../lib/thread.ts";
import { StatusChip } from "../../components/Chips.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Sheet } from "../../components/Sheet.tsx";
import { threadQs } from "../../components/post/Ask.tsx";
import { PutChips } from "../../components/post/PostHead.tsx";
import { Hl } from "../../components/post/util.tsx";
import { archivable, archiveThread } from "../../components/thread/Actions.tsx";
import { resetThreadUi, setThreadUi } from "../../components/thread/page-ui.ts";
import type { ThreadX } from "../../components/thread/types.ts";
import { useThreadPrs } from "../../components/thread/Results.tsx";
import { Sec } from "../../components/thread/Sec.tsx";
import { whereOf, Who } from "./board-parts.tsx";
import { OpenConvo } from "./Workbench.tsx";

// What's open over it, which Esc shuts first: a menu, a list to pick from, a picture or ⌘K.
const OVER = "dialog[open], .fb-menu, .mention-pop, .cmd-pop";

export function BoardThread({ id, close, sheet = false }: { id: string; close: () => void; sheet?: boolean }) {
  const o = useOpenThread(id, { bar: sheet });
  const detail = o?.detail || null;
  const row = useThreadRecord(sheet ? id : null);
  // Its whole conversation, not its last three.
  useLayoutEffect(() => {
    setThreadUi({ convoAll: true });
    return () => resetThreadUi();
  }, [id]);
  // One of yours with several agents has a page of its own kind (TalkPage).
  const talk = isTalkId(id);
  useEffect(() => {
    if (talk) replaceHash(threadHref(id));
  }, [talk, id]);
  // It opens at the end of its conversation, or at what it asks when that's further up.
  const box = useRef<HTMLElement>(null);
  const loaded = !!detail;
  useEffect(() => {
    if (!loaded) return;
    const t = getApp().open?.detail;
    const q = t && threadQs(t, getApp().data?.questions || []).find((x) => !x.answered);
    const chat = box.current?.querySelector<HTMLElement>(".wb-chat");
    const ask = q && chat?.querySelector<HTMLElement>(`[data-ask="${CSS.escape(q.id)}"]`);
    if (!ask) return;
    const above = ask.getBoundingClientRect().top - chat.getBoundingClientRect().top;
    if (above < 0) chat.scrollTop += above - 16;
  }, [loaded, id]);
  // The keys are the modal's while it's up, and go back to the card they came from.
  useLayoutEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    const under = [...document.querySelectorAll<HTMLElement>("[data-view], .top")];
    for (const el of under) el.inert = true;
    document.body.classList.add("has-bmodal");
    box.current?.focus({ preventScroll: true });
    return () => {
      for (const el of under) el.inert = false;
      document.body.classList.remove("has-bmodal");
      if (from?.isConnected) from.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    // Seen before the page's own handlers shut what's over it, then acted on after them.
    let over = false;
    const before = (e: KeyboardEvent) => {
      if (e.key === "Escape") over = !!document.querySelector(OVER);
    };
    const after = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || over) return;
      // What's written in a reply is kept as it shuts; another box (an answer, a comment on a diff's line) isn't left.
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable], ab-box");
      if (typing && !typing.closest('[data-draft^="c:"]')) return;
      close();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", after);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", after);
    };
  }, [close]);
  if (talk) return null;
  const known = detail || (o?.gone ? null : row);
  const t = known ? ({ ...known, files: known.files || [] } as unknown as ThreadX) : null;
  // Its machine too in the sheet, as the row under it says.
  const machine = sheet && t && !t.talk && !inCloud(t) ? whereWords(t.agent) : "";
  const where = t ? [machine, whereOf(t)].filter(Boolean).join(" · ") : "";
  const label = t?.title || "Thread";
  const hue = t ? hueVars(t.agent) : undefined;
  const head = (
    <header className="bmodal-h">
      <div className="bmodal-t">
        <h2 title={t?.title || undefined}>{t ? <Hl text={t.title || threadLabelled(t) || "Untitled thread"} /> : null}</h2>
        {t ? (
          <div className="bmodal-sub">
            <Who t={t} />
            {where && <span className="where">{where}</span>}
            <StatusChip thread={t} />
            <span className="post-meta bmodal-on">
              <PutChips thread={t} />
            </span>
          </div>
        ) : null}
      </div>
      {t && archivable(t) ? (
        <button
          className="icon-btn"
          type="button"
          title={t.archived ? "Unarchive" : "Archive"}
          aria-label={t.archived ? "Unarchive" : "Archive"}
          onClick={async () => {
            if ((await archiveThread(t.id, !t.archived, true)) && !t.archived) close();
          }}
        >
          <Icon name="archive" />
        </button>
      ) : null}
      <a className="icon-btn" href={threadPageHref(id)} title="Open page" aria-label="Open page">
        <Icon name="maximize" />
      </a>
      <button className="icon-btn" type="button" title="Close" aria-label="Close" onClick={close}>
        <Icon name="x" />
      </button>
    </header>
  );
  const body = (
    <>
      {detail && t ? <BoardPrs t={t} /> : null}
      {detail ? <OpenConvo key={id} detail={detail} /> : o?.gone ? <p className="wb-note muted">Thread not found.</p> : <Loading />}
    </>
  );
  if (sheet)
    return (
      <Sheet label={label} onClose={close} head={head} thread>
        <section className="tsheet-in" ref={box} data-board-open={id} style={hue}>
          {body}
        </section>
      </Sheet>
    );
  return createPortal(
    <div className="bmodal-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section className="bmodal" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={box} data-board-open={id} style={hue}>
        {head}
        {body}
      </section>
    </div>,
    document.body,
  );
}
// Its pull requests, over its conversation: folded to how many until you open them, which is kept apart from the fold on a
// thread's page.
function BoardPrs({ t }: { t: ThreadX }) {
  const prs = useThreadPrs(t);
  if (!prs.n) return null;
  return (
    <div className="bmodal-prs" data-board-prs>
      <Sec k="board-prs" label="Pull requests" count={<span className="muted">{prs.n}</span>}>
        {prs.rows}
      </Sec>
    </div>
  );
}
