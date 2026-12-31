// A doc's words on its page: as blocks, in the editor of @open-relics/react, or as Markdown, in one field. The page has its
// head, its tabs and its comments around them, so the editor has only the words (`bare`), and is told what's agentbook's own
// in them: the names after an @ (names.tsx), what the comments are on and what's suggested (editor.tsx's noteMarks), an agent
// asked at a line, and the files, the docs, the figures and the pictures it has.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Host } from "@open-relics/react";
import type { DocSelection, DocThing, DocTool, DocWays } from "@open-relics/react/editor";
import { askWords } from "../../../plugin/shared/holds-code.ts";
import { NOTE_FILE_MAX } from "../../../plugin/shared/notes.ts";
import { movedOff } from "../../../plugin/shared/notes-merge.ts";
import { post } from "../../lib/api.ts";
import type { Editors } from "../../lib/editors.ts";
import { fileSize, hueVars } from "../../lib/format.ts";
import { useKept } from "../../lib/frame-store.ts";
import { openWeb } from "../../lib/links.ts";
import { answerFrame, heightOf, liveFrame, themed } from "../../lib/live-frames.ts";
import { choicesOf, inlineHtml, parseBlocks } from "../../lib/notes-md.ts";
import { openTheirs, theirsOn, useMayOpen } from "../../lib/open-theirs.ts";
import { noteHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import { toast } from "../../lib/toast.ts";
import type { NoteRow } from "../../lib/types.ts";
import { Formula } from "../../relic/Formula.tsx";
import { Avatar, ThingFace } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { Mermaid } from "../visual/Mermaid.tsx";
import { Tex } from "../visual/Tex.tsx";
import { WithEditors } from "../WithEditors.tsx";
import { NE, noteAskAbout, noteAskKey, noteAskNext, noteAskOff, noteBlockKey, noteChip, noteCommentBlock, noteCommentSel, noteLayout, noteListen, noteMarks, noteMetIn, noteMetOk, noteSave, noteSuggestable, noteSuggestSel, noteTyped } from "./editor.tsx";
import { docSrc, figureKey, notePic } from "./files.ts";
import { useNames } from "./names.tsx";
import { getNote, noteById, noteCommentAgent, noteOpen, noteQuestion, noteRo, noteSays, openSugg, setNote, useDocText, useNote } from "./store.ts";
import type { Ask, NoteFull } from "./store.ts";

// The element its words are in, with the page's own listeners on while it's open.
export function NoteDoc({ n, ro }: { n: NoteFull; ro: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const md = useNote((s) => s.md);
  useLayoutEffect(() => noteListen(ref.current!), []);
  return (
    <div className="doc-b" data-note-doc ref={ref}>
      {md ? (
        <AsMarkdown n={n} ro={ro} />
      ) : (
        <WithEditors kind="doc" waits={<Loading />}>
          {(editors) => <AsBlocks key={n.id} n={n} ro={ro} editors={editors} />}
        </WithEditors>
      )}
    </div>
  );
}

function AsMarkdown({ n, ro }: { n: NoteFull; ro: boolean }) {
  const text = useDocText();
  const [first] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);
  // What others change comes in around the cursor.
  useLayoutEffect(() => {
    const src = ref.current!;
    if (src.value === text) return;
    const [from, to] = [src.selectionStart, src.selectionEnd].map((x) => movedOff(src.value, text, x));
    const top = src.scrollTop;
    src.value = text;
    if (document.activeElement === src) src.setSelectionRange(from, to);
    src.scrollTop = top;
  }, [text]);
  return (
    <>
      <textarea
        ref={ref}
        className="md-src"
        data-note-src
        spellCheck={false}
        aria-label="Markdown"
        readOnly={ro}
        defaultValue={first}
        onInput={(e) => noteTyped(e.currentTarget.value)}
        onCompositionStart={() => (NE.typing = true)}
        onCompositionEnd={() => (NE.typing = false)}
      />
      <p className="md-hint">
        The doc as Markdown, the way agents read a doc.{ro ? "" : " Change the text here, then Markdown again for the blocks."}
        {openSugg(n).length ? " Suggestions aren't in the text until you accept them." : ""}
      </p>
    </>
  );
}

const FIGURE = /\]\((files\/[\w.-]+\.html?)\)/gi;
function AsBlocks({ n, ro, editors: { RelicEditor } }: { n: NoteFull; ro: boolean; editors: Editors }) {
  const text = useDocText();
  const theme = useSyncExternalStore(onThemeChange, effectiveTheme);
  const me = useApp((s) => s.me?.username);
  const doc = useWays(n, ro, text);
  const host = useMemo(() => hostOf(n.id), [n.id]);
  // A figure in its words is a file that the editor has to know is there. What that draws is agentbook's to get (Figure).
  const files = useMemo(() => ({ ...Object.fromEntries([...text.matchAll(FIGURE)].map(([, path]) => [path, ""])), "doc.md": text }), [text]);
  const onFile = useMemo(() => (ro ? null : (file: File) => putFile(n.id, file)), [n.id, ro]);
  return <RelicEditor as="doc" files={files} host={host} doc={doc} theme={theme} user={me} onChange={ro ? undefined : (now) => noteTyped(String(now["doc.md"] ?? ""))} onFile={onFile} />;
}

/* ---------- what the editor is told ---------- */

// A chip, from its HTML.
function chipOf(html: string): HTMLElement | undefined {
  const box = document.createElement("template");
  box.innerHTML = html;
  return (box.content.firstElementChild as HTMLElement | null) || undefined;
}
// Each of these is the same for as long as it says the same: what's drawn is drawn again with one that's another.
function useWays(n: NoteFull, ro: boolean, text: string): DocWays {
  const { id } = n;
  const says = noteSays(n);
  const names = useNames(text);
  // A choice's colour, as the doc's choices say it.
  const tones = useMemo(() => (/^[ >\t]*(?:`{3,}|~{3,})[ \t]*choices\b/m.test(text) ? JSON.stringify(choicesOf(parseBlocks(text))) : "{}"), [text]);
  const show = useMemo(() => {
    const all = JSON.parse(tones) as ReturnType<typeof choicesOf>;
    const tone = (name: string, v: string) => all[name]?.find((c) => c.text === v)?.color || "";
    return ({ source }: DocThing) => chipOf(inlineHtml(source, { chip: noteChip, tone }));
  }, [tones, names]);
  // What the comments are on, and what's suggested: made again when one of them says something else than it did.
  const draft = useNote((s) => s.draft);
  const shaded = useApp(() => JSON.stringify([noteOpen(n, draft).map((c) => [c.id, c.quote, c.nth, noteCommentAgent(c), !!noteQuestion(c)]), openSugg(n).map((s) => [s.id, s.find, s.replace, s.nth, s.met, s.by]), ro]));
  const marks = useMemo<DocWays["marks"]>(() => (lines, source) => noteMarks(lines, source), [shaded, names]);

  const asks = useNote((s) => s.asks);
  const met = useMemo(() => new Map((ro ? [] : n.met || []).map((m) => [noteBlockKey(m.md), m])), [n.met, ro]);
  const numbers = /\bdata=["']?files\//.test(text);
  const under = useMemo<DocWays["under"]>(
    () => (block) => {
      const ask = asks[block.id];
      const two = met.size && !noteMetIn(block.id) ? met.get(noteBlockKey(block.markdown)) : undefined;
      const data = numbers && block.kind === "text" ? /^!\[[^\]\n]*\]\([^)\n]*\)\{[^}\n]*\bdata=["']?(files\/[\w.-]+)/.exec(block.markdown.trim())?.[1] : undefined;
      const question = !ro && block.kind === "code" && /^(?:ask|codex-prompt)\b/i.test(block.lang || "");
      if (!ask && !two && !data && !question) return null;
      return (
        <>
          {data ? (
            <a className="nb-data" href={`${docSrc(id, data)}?download=1`} download>
              Numbers
            </a>
          ) : null}
          {question ? (
            <button className="btn btn--sm btn--dark nb-qbtn" type="button" data-nb-q onClick={() => noteAskAbout(block.id, block.markdown.trim().replace(/^.*\n?/, "").replace(/\n?.*$/, "").trim())}>
              <Icon name="bot" />
              Ask
            </button>
          ) : null}
          {two ? (
            <div className="nb-met">
              <Icon name="history" />
              <span>Two changes met here</span>
              {two.left ? (
                <button type="button" data-nb-left onClick={() => leftOut(two.left!)}>
                  See what was left out
                </button>
              ) : null}
              <button type="button" data-nb-met onClick={() => void noteMetOk(two.md)}>
                OK
              </button>
            </div>
          ) : null}
          {ask ? <AskBar id={block.id} ask={ask} /> : null}
        </>
      );
    },
    [id, asks, met, numbers, ro],
  );
  const tools = useMemo<DocWays["tools"]>(() => (says ? (selected) => toolsOf(selected, ro) : undefined), [says, ro]);
  const own = useMemo<DocWays>(
    () => ({
      bare: true,
      captions: true,
      lists: true,
      open({ kind, says: name, src }) {
        if (kind === "name" && /^note:/i.test(name)) location.hash = noteHref(name.slice(5));
        const at = kind === "image" && src ? pictureAt(id, src) : "";
        if (at) window.open(at, "_blank", "noopener");
      },
      link(href) {
        const file = /^files\//.test(href) ? docSrc(id, href) : "";
        if (file) return () => void window.open(`${file}?download=1`, "_self");
        return href.startsWith("#/") ? () => (location.hash = href) : undefined;
      },
      card(href, label) {
        const sub = /^#\/notes\/([\w-]+)$/.exec(href)?.[1];
        return sub ? <SubDoc id={sub} label={label} /> : docSrc(id, href).startsWith("/api/notes/") ? <DocFile id={id} href={href} label={label} /> : null;
      },
      menu: (block) => [{ label: "Comment on this", icon: <Icon name="comment" />, run: () => noteCommentBlock(block) }],
      adds: [{ label: "Doc inside this one", icon: <Icon name="file" />, also: "page child sub note", put: () => makeInside(id) }],
      onKey: (e, selected) => keyed(e, selected, says, ro),
    }),
    [id, says, ro],
  );
  return useMemo(() => ({ ...own, names, show, marks, under, tools }), [own, names, show, marks, under, tools]);
}
const pictureAt = (id: string, src: string): string => (/^https?:/i.test(src) ? notePic(id, src) : docSrc(id, src));
function leftOut(version: string) {
  setNote({ versions: version });
  document.querySelector(".nh-tools")?.scrollIntoView({ block: "start", behavior: "smooth" });
}
// What can be done with what's selected, beside how it looks: a comment on it, and, for someone who can only comment, other
// words for it.
function toolsOf(selected: DocSelection, ro: boolean): DocTool[] {
  const comment: DocTool = {
    label: "Comment (⌘⇧M)",
    icon: (
      <>
        <Icon name="comment" />
        Comment
      </>
    ),
    run: () => noteCommentSel(selected),
  };
  if (!ro) return [comment];
  const find = noteSuggestable(selected);
  const suggest: DocTool = {
    label: "Suggest other words",
    icon: (
      <>
        <Icon name="pencil" />
        Suggest
      </>
    ),
    off: find ? undefined : "To suggest other words, select some on one line that the doc has only once",
    run: () => noteSuggestSel(find!),
  };
  return [comment, suggest];
}
function keyed(e: KeyboardEvent, selected: DocSelection, says: boolean, ro: boolean): boolean {
  if (e.isComposing) return false;
  const [mod, key] = [e.metaKey || e.ctrlKey, e.key.toLowerCase()];
  if (mod && e.shiftKey && key === "m") {
    if (!says || !selected.parts.some(({ from, to }) => to > from)) return false;
    noteCommentSel(selected);
    return true;
  }
  if (mod && !e.shiftKey && !e.altKey && key === "s" && !ro) {
    void noteSave();
    return true;
  }
  // On a line an agent was just @'d in: Enter asks it, Esc leaves it as a mention.
  const [at] = selected.parts;
  if (mod || e.shiftKey || e.altKey || !at || at.cell || !getNote().asks[at.id]) return false;
  if (key === "enter") noteAskKey(at.id);
  if (key !== "escape") return false;
  noteAskOff(at.id);
  return true;
}
// A doc inside this one: made now, linked here, and opened from the link.
async function makeInside(parent: string): Promise<string> {
  const r = await post("/api/notes", { title: "Untitled", parent });
  if (!r.ok) return "";
  toast("Made a doc inside this one.", { label: "Open the doc", run: () => (location.hash = noteHref(r.data.id)) });
  return `[Untitled](${noteHref(r.data.id)})`;
}
// A file put in the doc: it goes to the doc's own, and what's said when it can't is said with its name before it.
async function putFile(id: string, file: File): Promise<string> {
  if (file.size > NOTE_FILE_MAX) throw new Error(`a file in a doc may be ${fileSize(NOTE_FILE_MAX)} at most.`);
  const r = await fetch(`/api/notes/${encodeURIComponent(id)}/files?name=${encodeURIComponent(file.name || "picture.png")}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file })
    .then(async (x) => ({ ok: x.ok, data: await x.json() }))
    .catch(() => null);
  if (!r) throw new Error("agentbook can't be reached.");
  if (!r.ok) throw new Error(r.data.error || "the file didn't go up.");
  return r.data.path;
}

// Under a line you @'d an agent in, while the cursor's in it: what sends it. On a phone, the button is the way.
function AskBar({ id, ask }: { id: number; ask: Ask }) {
  return (
    <div className="nb-ask" style={hueVars(ask.agent)}>
      <button className="btn btn--sm btn--dark" type="button" data-nb-ask title={`Ask ${ask.name} about this line, to work at this spot (Enter)`} onClick={() => noteAskNext(id)}>
        <Avatar agent={ask.agent} size="av--xs" />
        Ask {ask.name}
        <kbd>↵</kbd>
      </button>
      <button className="icon-btn" type="button" data-nb-ask-off title="Leave as a mention (Esc)" aria-label="Leave as a mention" onClick={() => noteAskOff(id)}>
        <Icon name="x" />
      </button>
    </div>
  );
}
// A file of the doc's, to save: its name, as the doc calls it.
function DocFile({ id, href, label }: { id: string; href: string; label: string }) {
  const name = href.slice("files/".length);
  return (
    <a className="nb-file" href={`${docSrc(id, href)}?download=1`} download draggable={false} title={`Save ${label || name}`}>
      <span className="nb-file-k">{(/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] || "file").toUpperCase()}</span>
      <span className="nb-file-n">{label || name}</span>
      <Icon name="download" />
    </a>
  );
}
// A doc inside this one, by the title it has now.
function SubDoc({ id, label }: { id: string; label: string }) {
  useApp((s) => s.data?.notes);
  const sub = noteById(id);
  return (
    <a className="nb-sub" href={noteHref(id)} draggable={false}>
      <ThingFace kind="note" of={sub || ({ emoji: "📄" } as NoteRow)} className="em" />
      <span>{sub?.title || label || "Untitled"}</span>
    </a>
  );
}

/* ---------- what it draws with ---------- */

const hostOf = (id: string): Host => ({
  assetUrl: (path) => docSrc(id, path) || undefined,
  pictureUrl: (url) => notePic(id, url),
  openLink: openWeb,
  renderBlock: (kind, source) => (kind === "mermaid" ? <Mermaid src={source} /> : kind === "math" ? <Tex src={source} /> : <Formula source={source} inline />),
  renderFrame: ({ path = "", title }) => <Figure id={id} file={path.slice("files/".length)} title={title === path ? "Figure" : title} />,
});
// A figure's frame, once what it keeps in this browser is read: it's a live block (lib/live-frames.ts), whose state is the
// doc's, and a question it asks is a comment beside it. In someone else's doc, a browser that can't keep a figure from
// sending out what you type asks first, once for the doc (lib/open-theirs.ts).
function Figure({ id, file, title }: { id: string; file: string; title: string }) {
  const key = figureKey(id, file);
  const theirs = useNote((s) => theirsOn("note", s.note));
  const owner = useNote((s) => s.note?.owner_name);
  const ro = useNote((s) => noteRo(s.note));
  const may = useMayOpen(theirs);
  const kept = useKept(key);
  const shown = may && kept !== undefined;
  const ref = useRef<HTMLIFrameElement>(null);
  // As it starts: what it's told from then on, it's told in there.
  const [height] = useState(() => heightOf(key, 280));
  const src = useMemo(() => themed(`/api/notes/${encodeURIComponent(id)}/files/${encodeURIComponent(file)}`), [id, file]);
  useEffect(() => {
    if (!ref.current) return;
    return liveFrame(ref.current, {
      key,
      stores: true,
      state: () => getNote().note?.states?.[file],
      stateUrl: ro ? null : `/api/notes/${encodeURIComponent(id)}/state/${encodeURIComponent(file)}`,
      size: () => requestAnimationFrame(noteLayout),
      hear: (m, at) => {
        if (m.type === "query") answerFrame(at, m, { error: "A doc's figure has no routine to ask." });
        if (m.type === "ask") noteAskAbout(Number(at.closest<HTMLElement>("[data-b]")?.dataset.b), String(m.text || "").trim().slice(0, 4000));
      },
    });
  }, [id, file, key, ro, shown]);
  if (!may)
    return (
      <div className="nb-fig ask-open">
        <p>{askWords(navigator.userAgent, owner, "figure")}</p>
        <button className="btn btn--sm btn--dark" type="button" onClick={() => openTheirs(theirs!)}>
          Open
        </button>
      </div>
    );
  if (!shown) return <div className="nb-fig" style={{ height }} />;
  return <iframe ref={ref} className="nb-fig" name={kept} title={title} sandbox="allow-scripts" scrolling="no" style={{ height }} src={src} />;
}
