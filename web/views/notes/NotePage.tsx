// A note's page (#/notes/:id): its head, its title and icon, its words as blocks you edit in place (DocEdit.tsx),
// its foot, and beside them its threads and comments. The note is fetched when the page opens, on each stream hello, and
// when the chrome says it changed (a comment, an answer, a suggestion, a version, or a comment's launch became its
// thread). What you're typing is kept (editor.tsx's noteTake).
import { useEffect, useLayoutEffect, useRef } from "react";
import { ThingFace } from "../../components/Avatar.tsx";
import { ThingFacePicker } from "../../components/agents/AvatarPicker.tsx";
import { Icon } from "../../components/Icon.tsx";
import { SideColumn, useSideThreads } from "../../components/SideColumn.tsx";
import { Loading } from "../../components/Loading.tsx";
import { post } from "../../lib/api.ts";
import { useSided } from "../../components/Shell.tsx";
import { NE, noteEmojiPick, noteFocus, noteFresh, noteSave, noteTitleTyped } from "../../components/notes/editor.tsx";
import { NoteDoc } from "../../components/notes/DocEdit.tsx";
import { NoteCrumbs, NoteTools } from "../../components/notes/Head.tsx";
import { NoteEmoji, NoteSuggest } from "../../components/notes/Pop.tsx";
import { NoteKeep, NoteLookPanel } from "../../components/notes/Keep.tsx";
import { NoteVersions } from "../../components/notes/Versions.tsx";
import { NoteTabs } from "../../components/notes/Tabs.tsx";
import { NoteRail } from "../../components/notes/Rail.tsx";
import { getNote, loadNote, noteRo, resetNote, useNote } from "../../components/notes/store.ts";
import { MENU, useMedia } from "../../lib/chrome.ts";
import { loadEditors } from "../../lib/editors.ts";
import { plural } from "../../lib/format.ts";
import { onHello } from "../../lib/live.ts";
import { artifactsHref } from "../../lib/artifacts.ts";
import { setFull } from "../../lib/full.ts";
import { useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { PageData } from "../../lib/types.ts";

export function NotePage() {
  const id = useRoute().id;
  const n = useNote((s) => s.note);
  const look = useNote((s) => s.look);
  const versions = useNote((s) => s.versions);
  const emoji = useNote((s) => s.emoji);
  const data = useApp((s) => s.data);
  const draft = useNote((s) => s.draft);
  // A comment being written is beside its words, which full screen hides.
  useEffect(() => {
    if (draft) setFull(false);
  }, [draft]);
  const sided = !useMedia(MENU);
  const threads = useSideThreads();
  useSided(sided && !threads);

  // Opening it: nothing of the last note's, then this one. Leaving it: what you typed is saved now, not in a second.
  useEffect(() => {
    noteFresh();
    resetNote();
    loadNote();
    // Its editor comes beside it. When that can't, the doc says so in its words' place.
    loadEditors("doc").catch(() => {});
    const off = onHello(() => void loadNote());
    return () => {
      off();
      noteSave({ leaving: true });
      resetNote();
    };
  }, [id]);

  // The open note changed (a comment, an answer, a suggestion, a version), or a comment's launch became its thread
  // (so its card says the thread is on it, not "Starting its thread…" until the answer): look again.
  const prev = useRef<PageData | null>(data);
  useEffect(() => {
    const was = prev.current;
    prev.current = data;
    if (was === data) return;
    const started = new Set((getNote().note?.comments || []).map((c) => c.launch).filter(Boolean));
    const nv = (d: PageData | null) => JSON.stringify([(d?.notes || []).filter((x) => x.id === id).map((x) => [x.rev, x.version, x.archived]), (d?.launches || []).filter((l) => started.has(l.id)).map((l) => l.post)]);
    if (nv(was) !== nv(data)) loadNote();
  }, [data, id]);

  if (!n || n.missing || n.id !== id)
    return (
      <div className="shell-msg">
        {n?.missing && n.id === id ? <p>Doc not found or not shared with you.</p> : <Loading />}
        <a className="btn" href={artifactsHref("doc")}>
          Every doc
        </a>
      </div>
    );
  // Someone who can't change it (on it to comment or to view) reads it: no typing, nothing to
  // accept. Who can comment does it on the words they select, and in the comments (Pop.tsx, Rail.tsx).
  const ro = noteRo(n);
  return (
    <div className={`shell note-shell${ro ? " is-ro" : ""}`} data-width={n.look?.width}>
      <aside className={`col-side${sided && threads ? " col-side--threads" : ""}`}>{sided && <SideColumn />}</aside>
      <main className="note-main">
        <NoteCrumbs n={n} />
        <NoteTabs n={n} ro={ro} />
        <article className="card note-card" data-font={n.look?.font}>
          <NoteTools n={n} />
          {look && !ro ? <NoteLookPanel n={n} /> : null}
          {versions !== null && !ro ? <NoteVersions n={n} at={versions} /> : null}
          {ro ? (
            <span className="nh-emoji">
              <ThingFace kind="note" of={{ ...n, emoji }} className="nh-face" />
            </span>
          ) : (
            <ThingFacePicker
              kind="note"
              of={{ ...n, emoji }}
              className="nh-face"
              btn="nh-emoji"
              done={loadNote}
              more={(close) => (
                <button
                  className="av-opt"
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    const at = document.querySelector(".note-card .nh-emoji")?.getBoundingClientRect();
                    close();
                    // An emoji picked here is the note's, as it's saved: its picture goes now.
                    if (n.picture && !(await post(`/api/notes/${encodeURIComponent(n.id)}/avatar`, { avatar: null })).ok) return;
                    if (n.picture) loadNote();
                    if (at) noteEmojiPick(at);
                  }}
                >
                  <Icon name="smile" />
                  Pick an emoji
                </button>
              )}
            />
          )}
          <NoteTitle ro={ro} />
          <NoteDoc n={n} ro={ro} />
          <div className="note-foot">
            <span>{plural(n.words || 0, "word")}</span>
          </div>
        </article>
        {ro ? null : <NoteKeep n={n} />}
      </main>
      <NoteRail n={n} />
      <NoteEmoji />
      <NoteSuggest />
    </div>
  );
}

// Its title, typed in place: what the store has shows in it unless you're typing in it. Enter goes to its words.
function NoteTitle({ ro }: { ro: boolean }) {
  const title = useNote((s) => s.title);
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    NE.title = ref.current;
    return () => {
      if (NE.title === ref.current) NE.title = null;
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.textContent !== title) el.textContent = title;
  });
  return (
    <h1
      ref={ref}
      className="nh-title"
      contentEditable={!ro}
      suppressContentEditableWarning
      spellCheck={false}
      data-ph="Untitled"
      onInput={(e) => noteTitleTyped(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        noteFocus();
      }}
    />
  );
}
