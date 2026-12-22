// An artifact (design/artifacts.md): a page whose body is an HTML document of its own, with its files. Its Page tab
// is that document in a frame (server/api/artifacts.ts serves it under a link good for an hour, sandboxed, with no
// network but its own files); its Source tab, its files as text; Versions, what each version changed file by file,
// with a diff for each. Open shows it alone in a tab, Download gives its files, and its keepers upload new ones.
import { PACKAGE_FILE, RELIC_JSON, isRelicMessage } from "../../../plugin/shared/relic.ts";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FormEvent, KeyboardEvent } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { fileSize, plural } from "../../lib/format.ts";
import { openWeb } from "../../lib/links.ts";
import { theirsOn, useMayOpen } from "../../lib/open-theirs.ts";
import { noteHref, pageHref } from "../../lib/route.ts";
import { heardMade } from "../../lib/side.ts";
import { useApp } from "../../lib/store.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import { editorProps, frameTheme } from "../../lib/live-frames.ts";
import { toast } from "../../lib/toast.ts";
import { useChrome } from "../../lib/chrome.ts";
import { isFull, setFull } from "../../lib/full.ts";
import { AskToOpen } from "../AskToOpen.tsx";
import { Icon } from "../Icon.tsx";
import { Menu } from "../Menu.tsx";
import { DiffView } from "../thread/diff-view.tsx";
import { askPage } from "./grid.tsx";
import { ARTIFACT_BYTES, ARTIFACT_FILES } from "../../../plugin/shared/artifacts.ts";
import { BOARD_JSON, blankBoard, boardFiles, boardText } from "../../../plugin/shared/board.ts";
import { isItsRows, typeOfFiles, typeOfPage } from "../../../plugin/shared/artifact-type.ts";
import { READ_FILES, bringIn } from "../../../plugin/shared/canvas.ts";
import { SHEET_FILE, SHEET_JSON, blankShape, shapeText } from "../../../plugin/shared/sheet.ts";
import { unzip } from "../../../plugin/shared/unzip.ts";
import type { PageRow } from "../../lib/types.ts";
import type { PageRec } from "./pages.ts";
import { setPageUi, usePageUi } from "./state.ts";
import { answerUse, readsNoMore } from "./app-use.ts";
import { keep, useKept } from "../../lib/frame-store.ts";
import { DashSources, DashStrip, filtersIn, useDash } from "./sources.tsx";

const enc = encodeURIComponent;
export const isArtifact = (p: { kind?: string } | null | undefined) => p?.kind === "artifact";
// A dashboard with a layout of its own: its frame runs agentbook's dashboard code (./sources.tsx).
export const isDashPage = (p: PageRec) => isArtifact(p) && typeOfPage(p) === "dashboard";
// Slides: its frame runs agentbook's viewer (web/deck/), which prints and takes the whole screen.
const isDeck = (p: PageRec) => typeOfPage(p) === "slides";
// A Sheet or a whiteboard: its frame hears of every change to its rows, so it loads once (web/sheet/, web/board/).
const hearsAll = isItsRows;
// What an artifact is on as someone else's code (lib/open-theirs.ts): null for yours, and for rows, which agentbook's
// own code draws.
const theirCode = (p: PageRec) => (isItsRows(p) ? null : theirsOn("page", p));
export const artifactSize = (p: PageRec) => Object.values(p.files || {}).reduce((n, f) => n + f.size, 0);

// Its link for a version (0: as it is now), asked for again when it gets a new one, so a frame open on it shows what an
// agent just wrote.
function useArtifactLink(p: PageRec, v: number): { url: string | null; error: string | null; retry: () => void } {
  const [tries, setTries] = useState(0);
  const retry = () => setTries((n) => n + 1);
  const [got, setGot] = useState<{ key: string; url: string | null; error: string | null }>({ key: "", url: null, error: null });
  const key = `${p.id}@${v}#${tries}`;
  useEffect(() => {
    let off = false;
    fetch(`/api/pages/${enc(p.id)}/artifact${v ? `?v=${v}` : ""}`)
      .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
      .then(({ ok, body }) => !off && setGot({ key, url: ok ? body.url : null, error: ok ? null : body.error || `Couldn't open ${p.title}.` }))
      .catch(() => !off && setGot({ key, url: null, error: `Couldn't open ${p.title}: agentbook isn't answering.` }));
    return () => void (off = true);
  }, [key]);
  return got.key === key ? { ...got, retry } : { url: null, error: null, retry };
}

// The artifact itself, in a frame that fills the view under its head: its scripts run, but in no site's origin and
// with no network but its own files. It opens in agentbook's theme, at the #name the address has (?in=), and is
// told of each change of theme; a #name it goes to goes in the address, so a link to the page opens it there.
// When it saves some of its own files (claude.use("artifact"), app-use.ts) it stays as it is, on the version it loaded:
// its page has what it saved. So it does while it says there's something in it not saved yet (a deck being changed).
export function ArtifactFrame(x: { p: PageRec; v?: number | null }) {
  const on = theirCode(x.p);
  return useMayOpen(on) ? <OpenArtifact {...x} /> : <AskToOpen on={on!} who={x.p.owner} what="page" />;
}
function OpenArtifact({ p, v = null }: { p: PageRec; v?: number | null }) {
  // The version its files last changed in: one of its rows since has nothing new to load.
  const at = p.files_v ?? p.version;
  const own = useRef({ page: p.id, loaded: at, saving: false, held: false, saved: 0 });
  if (own.current.page !== p.id) own.current = { page: p.id, loaded: at, saving: false, held: false, saved: 0 };
  const o = own.current;
  const [, again] = useState(0);
  if (!v && !o.saving && !o.held && at > Math.max(o.loaded, o.saved)) Object.assign(o, { loaded: at, saved: 0 });
  const { url, error, retry } = useArtifactLink(p, v ?? (hearsAll(p) ? 0 : o.loaded));
  const ref = useRef<HTMLIFrameElement>(null);
  const end = useChrome((s) => s.fullEnd);
  const dash = useDash(ref, p);
  const data = useArtifactData(p, v);
  const part = useApp((s) => (s.route.name === "page" && s.route.id === p.id ? s.route.in || null : null));
  useBridge(ref, p, v, data, {
    shown: () => own.current.saved || own.current.loaded,
    saving: (on, stay) => {
      own.current.saving = on;
      if (stay) own.current.saved = stay;
      again((n) => n + 1);
    },
    // Someone's typing in it: a new version waits until that's saved.
    hold: (on) => {
      own.current.held = on;
      if (!on) again((n) => n + 1);
    },
    hear: dash.hear,
  });
  useEffect(() => onThemeChange(() => { if (ref.current) frameTheme(ref.current); }), []);
  // Where it opens is fixed when its link comes: a later #name of its own is its frame's, not a new load.
  const kept = useKept(p.id);
  const src = useRef<{ url: string; src: string; name: string } | null>(null);
  if (url && kept !== undefined && src.current?.url !== url) src.current = { url, name: kept, src: `${url}?theme=${effectiveTheme()}${isDashPage(p) ? filtersIn(p) : ""}${part ? `#${enc(part)}` : ""}` };
  if (error)
    return (
      <p className="muted art-wait" role="alert">
        {error}{" "}
        <button className="btn btn--line btn--sm" type="button" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (!url || !src.current) return <p className="muted art-wait">Opening…</p>;
  const frame = <iframe ref={ref} {...editorProps(typeOfPage(p))} className="art-frame" name={src.current.name} src={src.current.src} sandbox={isDeck(p) ? "allow-scripts allow-modals" : "allow-scripts"} allow={isDeck(p) ? "fullscreen" : undefined} title={p.title} referrerPolicy="no-referrer" />;
  if (!isDashPage(p)) return frame;
  return (
    <div className={`ds${dash.d.open ? " is-open" : ""}`}>
      {end ? createPortal(<DashStrip p={p} dash={dash} />, end) : <DashStrip p={p} dash={dash} />}
      {frame}
      {dash.d.open ? <DashSources dash={dash} /> : null}
    </div>
  );
}
// Its #name, in agentbook's address as ?in=<name> (replacing the address, not adding to its history: Back leaves the
// page, as it does from any other).
function keepPart(p: PageRec, v: number | null, hash: string) {
  if (v) return;
  const name = decodeURIComponent(String(hash || "")).slice(0, 200);
  const [path, qs = ""] = location.hash.split("?");
  if (!path.startsWith(`#/pages/${enc(p.id)}`)) return;
  const q = new URLSearchParams(qs);
  setPageUi({ part: name });
  if ((q.get("in") || "") === name) return;
  if (name) q.set("in", name);
  else q.delete("in");
  const next = `${path}${q.size ? `?${q}` : ""}`;
  history.replaceState(history.state, "", `${location.pathname}${location.search}${next}`);
}

// What its live routine last returned (the page's live loop, grid.tsx useLivePoll, asks it while it's open): its
// frame's agentbook.data. Only for the artifact as it is, and undefined before there's any.
const ARTIFACT_DATA = "artifact";
function useArtifactData(p: PageRec, v: number | null): { data?: unknown } | undefined {
  const L = usePageUi((s) => s.live[p.id]);
  if (v && v !== p.version) return undefined;
  for (const x of L?.routines || []) {
    const got = (x.widgets || []).find((y) => y.id === ARTIFACT_DATA);
    if (got) return got; // the same object until the routine answers again
  }
  return undefined;
}

// What its frame says (server/page-frame.ts, withArtifactBridge): it's ready, a query, and, right after a click in
// it, a question for its agents or a link to open; and what its page asks of claude.use (app-use.ts). What it's told:
// its data, whenever that changes.
function useBridge(ref: { current: HTMLIFrameElement | null }, p: PageRec, v: number | null, data: { data?: unknown } | undefined, own: { shown: () => number; saving: (on: boolean, stay?: number) => void; hold: (on: boolean) => void; hear: (m: { type?: string } & Record<string, unknown>) => void }) {
  const hear = useRef(own.hear);
  hear.current = own.hear;
  const now = useRef({ p, v, data });
  now.current = { p, v, data };
  const was = useRef(true); // full screen before it asked for it
  const tell = () => {
    const d = now.current.data;
    if (d) ref.current?.contentWindow?.postMessage({ relic: 1, agentbook: 1, type: "data", data: d.data ?? null }, "*");
  };
  useEffect(tell, [data]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const f = ref.current;
      const m = e.data;
      if (!f || e.source !== f.contentWindow || !isRelicMessage(m) || typeof m.type !== "string") return;
      const { p, v } = now.current;
      if (m.type === "ready" || m.type === "hash") keepPart(p, v, String(m.hash ?? ""));
      if (m.type === "hash") return;
      if (m.type === "ready") return tell();
      if (m.type === "dash" || m.type === "source" || m.type === "rows") return hear.current(m);
      if (m.type === "query") return void query(f, p, v, m);
      if (m.type === "store") return v && v !== p.version ? undefined : keep(p.id, m);
      if (m.type === "use") return void answerUse(f, p, m, { old: v && v !== p.version ? v : 0, shown: own.shown(), saving: own.saving });
      if (m.type === "hold") return own.hold(!!m.on);
      // Presented where the browser gives a frame no full screen of its own: agentbook's, until it ends.
      if (m.type === "full" && !m.on) {
        if (!was.current) setFull(false);
        was.current = true;
        return;
      }
      if (navigator.userActivation && !navigator.userActivation.isActive) return;
      if (m.type === "full") {
        was.current = isFull();
        setFull(true);
      }
      if (m.type === "open") {
        openWeb(m.url);
      }
      if (m.type === "ask" && !v) askPage(p.id, String(m.text || "").trim().slice(0, 4000));
    };
    addEventListener("message", on);
    return () => {
      removeEventListener("message", on);
      if (ref.current) readsNoMore(ref.current);
    };
  }, []);
}
// agentbook.query(params): its live routine runs with those params, and its answer is the routine's data.
async function query(f: HTMLIFrameElement, p: PageRec, v: number | null, m: { id?: unknown; params?: unknown }) {
  const reply = (x: object) => f.contentWindow?.postMessage({ relic: 1, agentbook: 1, type: "answer", id: m.id, ...x }, "*");
  if (v && v !== p.version) return reply({ error: "Only the latest version asks the routine." });
  type Got = { routines?: { ok?: boolean; error?: string; at?: string; widgets?: { id: string; data?: unknown }[] }[] };
  const res = await post<Got>(`/api/pages/${enc(p.id)}/live`, { widget: ARTIFACT_DATA, params: m.params && typeof m.params === "object" ? m.params : {}, filters: {} }).catch(() => null);
  const x = (res?.ok && res.data.routines) || [];
  if (!x[0]) return reply({ error: res && !res.ok ? "It couldn't ask." : "No live routine gives it data." });
  if (!x[0].ok && !x[0].widgets) return reply({ error: x[0].error || "It failed." });
  reply({ data: (x[0].widgets || []).find((y) => y.id === ARTIFACT_DATA)?.data ?? null, at: x[0].at });
}

// Open (alone in a tab: the server frames it there too) and Download, in its head; Upload new files for its keepers.
export function ArtifactActs({ p }: { p: PageRec }) {
  const [busy, setBusy] = useState(false);
  const may = useMayOpen(theirCode(p));
  const open = async () => {
    const r = await getJSON<{ url: string }>(`/api/pages/${enc(p.id)}/artifact`);
    if (r?.url) window.open(r.url, "_blank", "noopener,noreferrer");
    else toast(`Couldn't open ${p.title}.`);
  };
  const replace = () =>
    pickArtifact(async ({ files, notes }) => {
      setBusy(true);
      const res = await post<{ version: number; changed?: boolean }>(`/api/pages/${enc(p.id)}/files`, { files });
      setBusy(false);
      if (res.ok) toast([res.data.changed ? `Saved as v${res.data.version}.` : "No changes.", ...notes].join(" "));
    });
  return (
    <>
      {may ? (
        <button className="icon-btn pg-act" type="button" aria-label="Open in a new tab" title="Open in a new tab" onClick={open}>
          <Icon name="external" />
        </button>
      ) : null}
      <Menu className="at-menu at-down" label="Download" title="Download" button={<span className="icon-btn pg-act"><Icon name="download" /></span>}>
        {(close) => (
          <>
            <a className="fb-row" role="menuitem" href={`/api/pages/${enc(p.id)}/download`} download onClick={close}>
              <Icon name="code" />
              <span className="fb-nm">{homeAs(p)}</span>
            </a>
            <a className="fb-row" role="menuitem" href={`/api/pages/${enc(p.id)}/download?as=relic`} download onClick={close}>
              <Icon name="inbox" />
              <span className="fb-nm">Open Relics (.relic)</span>
            </a>
          </>
        )}
      </Menu>
      {p.can_edit && !p.archived ? (
        <button className="btn pg-upload" type="button" disabled={busy} onClick={replace}>
          <Icon name="share" />
          <span className="pg-edit-t">{busy ? "Uploading…" : "Upload"}</span>
        </button>
      ) : null}
    </>
  );
}

// The file its type downloads as (server/api/artifacts.ts).
function homeAs(p: PageRec): string {
  const type = typeOfPage(p);
  return type === "sheet" ? "Excel (.xlsx)" : type === "slides" || (type !== "whiteboard" && Object.keys(p.files || {}).length === 1) ? "HTML (.html)" : "Files (.zip)";
}

/* ---------- its Source tab ---------- */

type FileRow = { path: string; size: number; type: string; text: boolean };
type FileShown = { path: string; size: number; type: string; text?: string | null; binary?: boolean; big?: boolean };

export function SourceTab({ p }: { p: PageRec }) {
  const [path, setPath] = useState("index.html");
  const [got, setGot] = useState<{ key: string; files: FileRow[]; file: FileShown | null } | null>(null);
  // By hand (its owner and whoever can edit it): the file being changed, from the version it was opened at.
  // It stays while another file is looked at, and shows again on its own.
  const [edit, setEdit] = useState<{ path: string; text: string; was: string; base: number; isNew?: boolean } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const key = `${p.id}@${p.version}/${path}`;
  useEffect(() => {
    let off = false;
    getJSON<{ files: FileRow[]; file: FileShown | null }>(`/api/pages/${enc(p.id)}/files?path=${enc(path)}`).then((r) => !off && r && setGot({ key, ...r }));
    return () => void (off = true);
  }, [key]);
  const files = got?.files || Object.entries(p.files || {}).map(([path, f]) => ({ path, size: f.size, type: f.type, text: true }));
  const f = got?.key === key ? got.file : null;
  const lines = f?.text != null ? f.text.split("\n") : null;
  const canEdit = !!p.can_edit && !p.archived;
  const editing = edit && edit.path === path ? edit : null;
  const pick = (x: string) => setPath(x);
  const add = (e: FormEvent) => {
    e.preventDefault();
    const name = (adding || "").trim().replace(/^\.?\//, "");
    if (!/^[\w\-.~@+ /]+\.(html?|css|m?js|json|txt|md|csv|svg|xml)$/i.test(name) || name.split("/").some((x) => !x || x.startsWith("."))) return void toast("A text file's path: app.js, css/site.css, data.json.");
    if (files.some((x) => x.path === name)) return void toast(`It has ${name} already.`);
    if (edit && edit.text !== edit.was) return void toast(`Save or cancel what you changed in ${edit.path} first.`);
    setAdding(null);
    setPath(name);
    setEdit({ path: name, text: "", was: "", base: p.version, isNew: true });
  };
  return (
    <div className="pg-body art-src">
      <section className="card art-files">
        <h3>
          Files <small>{fileSize(files.reduce((n, x) => n + x.size, 0))}</small>
          {canEdit && adding == null ? (
            <button className="icon-btn art-add" type="button" aria-label="Add a file" title="Add a text file" onClick={() => setAdding("")}>
              <Icon name="plus" />
            </button>
          ) : null}
        </h3>
        {adding != null ? (
          <form className="art-new" onSubmit={add}>
            <input autoFocus value={adding} placeholder="app.js" aria-label="The new file's path" onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setAdding(null)} />
            <button className="btn btn--sm" type="submit">
              Add
            </button>
          </form>
        ) : null}
        {files.map((x) => (
          <button key={x.path} type="button" className={`art-file${x.path === path ? " is-on" : ""}`} onClick={() => pick(x.path)}>
            <Icon name={x.text ? "code" : x.type.startsWith("image/") ? "image" : "file"} />
            <span>{x.path}</span>
            <small>{edit?.path === x.path && edit.text !== edit.was ? "changed" : fileSize(x.size)}</small>
          </button>
        ))}
        {edit?.isNew && !files.some((x) => x.path === edit.path) ? (
          <button type="button" className={`art-file${edit.path === path ? " is-on" : ""}`} onClick={() => setPath(edit.path)}>
            <Icon name="code" />
            <span>{edit.path}</span>
            <small>new</small>
          </button>
        ) : null}
      </section>
      <section className="card art-text">
        <h3>
          <span>{path}</span>
          {editing ? null : f ? <small>{f.type.split(";")[0]}</small> : null}
          {canEdit && !editing && f?.text != null ? (
            <button className="btn btn--sm art-edit-btn" type="button" onClick={() => (edit && edit.text !== edit.was ? toast(`Save or cancel what you changed in ${edit.path} first.`) : setEdit({ path, text: f.text, was: f.text, base: p.version }))}>
              <Icon name="pencil" />
              Edit
            </button>
          ) : null}
        </h3>
        {editing ? (
          <SourceEditor p={p} edit={editing} onText={(text) => setEdit({ ...editing, text })} onDone={() => setEdit(null)} />
        ) : !f ? (
          <p className="muted">Loading it…</p>
        ) : f.binary ? (
          <p className="muted">
            Not text ({f.type.split(";")[0]}, {fileSize(f.size)}). Download has it.
          </p>
        ) : f.big ? (
          <p className="muted">It's {fileSize(f.size)}, too big to show here. Download has it.</p>
        ) : (
          <div className="art-code">
            <table>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className="ln">{i + 1}</td>
                    <td className="code">{l}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// A file, changed by hand: Save makes a version (its web pieces taken in, as an agent's write's are), refused if the
// artifact changed since it was opened. ⌘S saves; Tab puts in two spaces. Remove takes the file out, as a version.
function SourceEditor({ p, edit, onText, onDone }: { p: PageRec; edit: { path: string; text: string; was: string; base: number; isNew?: boolean }; onText: (t: string) => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const changed = edit.text !== edit.was;
  const send = async (body: object, said: (v: number) => string) => {
    setBusy(true);
    const r = await post<{ version?: number; changed?: boolean; web?: { taken: number; missed: { url: string; why: string }[] } }>(`/api/pages/${enc(p.id)}/source`, { base: edit.base, path: edit.path, ...body });
    setBusy(false);
    if (!r.ok) return;
    const missed = r.data.web?.missed?.length || 0;
    toast(r.data.changed ? `${said(r.data.version)}${missed ? `. ${plural(missed, "piece")} from the web couldn't be taken in, so ${missed === 1 ? "it doesn't" : "they don't"} load.` : "."}` : "Nothing changed, so no new version.");
    onDone();
  };
  const save = () => !busy && send({ text: edit.text }, (v) => `Saved v${v}`);
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "s") {
      e.preventDefault();
      save();
    } else if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const t = e.currentTarget;
      const [a, b] = [t.selectionStart, t.selectionEnd];
      onText(`${edit.text.slice(0, a)}  ${edit.text.slice(b)}`);
      requestAnimationFrame(() => t.setSelectionRange(a + 2, a + 2));
    }
  };
  return (
    <div className="art-editor">
      <div className="art-edit-acts">
        <button className="btn btn--dark" type="button" disabled={busy} onClick={save}>
          {busy ? "Saving…" : edit.isNew ? "Add it" : "Save"}
        </button>
        <button className="btn" type="button" disabled={busy} onClick={() => (!changed || leaving ? onDone() : setLeaving(true))}>
          {changed && leaving ? "Throw away what you changed" : "Cancel"}
        </button>
        {!edit.isNew && edit.path !== "index.html" ? (
          removing ? (
            <button className="btn btn--red" type="button" disabled={busy} onClick={() => send({ remove: true }, (v) => `Removed it, as v${v}`)}>
              Remove {edit.path}
            </button>
          ) : (
            <button className="btn btn--line" type="button" disabled={busy} onClick={() => setRemoving(true)}>
              Remove…
            </button>
          )
        ) : null}
        <small>Saving makes v{p.version + 1}. ⌘S saves.</small>
      </div>
      <textarea className="art-edit" value={edit.text} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={`${edit.path}'s text`} autoFocus onChange={(e) => onText(e.target.value)} onKeyDown={keys} />
    </div>
  );
}

/* ---------- a file's diff, in Versions ---------- */

type Diffed = { hunks?: { oldStart: number | null; oldLines: number; newStart: number | null; newLines: number; lines: string[] }[]; binary?: boolean; nodiff?: boolean; added?: boolean; removed?: boolean; more?: number; error?: string };
export function FileDiff({ p, v, path }: { p: PageRec; v: number; path: string }) {
  const [d, setD] = useState<Diffed | null>(null);
  useEffect(() => {
    let off = false;
    fetch(`/api/pages/${enc(p.id)}/diff?v=${v}&path=${enc(path)}`)
      .then(async (r) => (r.ok ? r.json() : { error: (await r.json().catch(() => ({}))).error || "No diff to show." }))
      .then((x) => !off && setD(x));
    return () => void (off = true);
  }, [p.id, v, path]);
  if (!d) return <p className="dv-wait">Loading the diff…</p>;
  return <DiffView f={d.binary ? { binary: true } : d.nodiff ? { nodiff: true } : d.error ? { error: d.error } : { hunks: d.hunks, more: d.more }} />;
}

/* ---------- one uploaded by hand ---------- */

// By its path, so esbuild leaves it out of app.js (as KaTeX is).
const PPTX_JS = "/pptx/pptx.js";
const XLSX_JS = "/xlsx/xlsx.js";
// What was picked or dropped, as an artifact's files, each as base64 for the server: an HTML file, a folder with its
// index.html, a canvas's canvas.json or a deck's deck.json, a .zip of one (claude.ai's own, say), however deep it sits in
// it (plugin/shared/canvas.ts's bringIn), a PowerPoint file, which becomes slides (plugin/shared/pptx.ts), or an Excel
// file or a CSV, which becomes a Sheet (plugin/shared/sheet-import.ts). Null, with a toast that says why, when it can't
// be one.
export type ArtifactUpload = { files: Record<string, string>; title: string; notes: string[]; filename?: string };
export async function readArtifact(list: File[]): Promise<ArtifactUpload | null> {
  let given: Record<string, Uint8Array> = {};
  let notes: string[] = [];
  const zip = list.length === 1 && PACKAGE_FILE.test(list[0].name) ? list[0] : null;
  const ppt = list.length === 1 && /\.pptx$/i.test(list[0].name) ? list[0] : null;
  const sheet = list.length === 1 && SHEET_FILE.test(list[0].name) ? list[0] : null;
  if (sheet) {
    const reader = await (import(XLSX_JS) as Promise<typeof import("../../lib/xlsx.ts")>).catch(() => null);
    if (!reader) return void toast("Couldn't read the file: agentbook can't be reached.");
    const r = await reader.sheetFromFile(sheet.name, new Uint8Array(await sheet.arrayBuffer()), inflate, sheetPlace());
    if ("error" in r) return void toast(r.error);
    const files: Record<string, string> = {};
    for (const [p, text] of Object.entries<string>(r.files)) files[p] = await base64(new TextEncoder().encode(text));
    return { files, title: sheet.name.replace(SHEET_FILE, ""), notes: r.notes };
  }
  if (ppt) {
    const reader = await (import(PPTX_JS) as Promise<typeof import("../../lib/pptx.ts")>).catch(() => null);
    if (!reader) return void toast("Couldn't read the PowerPoint file: agentbook can't be reached.");
    const { PPTX_LIMITS, pptxDeck } = reader;
    const r = await unzip(new Uint8Array(await ppt.arrayBuffer()), inflate, PPTX_LIMITS);
    const deck = "error" in r ? r : pptxDeck(r.files, ppt.name.replace(/\.pptx$/i, ""));
    if ("error" in deck) return void toast(deck.error);
    given = deck.files;
    notes = deck.notes;
  } else if (zip) {
    const r = await unzip(new Uint8Array(await zip.arrayBuffer()), inflate, { max: ARTIFACT_BYTES, files: READ_FILES });
    if ("error" in r) return void toast(r.error);
    Object.assign(given, r.files);
  } else {
    // A folder's files are named from the folder itself; its hidden files and node_modules are left out.
    const rel = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const files = list.filter((f) => !rel(f).split("/").some((x) => x.startsWith(".") || x === "node_modules"));
    const most = boardFiles(files.map(rel)) ? READ_FILES : ARTIFACT_FILES;
    if (files.length > most) return void toast(`${files.length} files, over the limit of ${most}.`);
    const bytes = files.reduce((n, f) => n + f.size, 0);
    if (bytes > ARTIFACT_BYTES) return void toast(`${fileSize(bytes)}, over the limit of ${fileSize(ARTIFACT_BYTES)}.`);
    for (const f of files) given[rel(f)] = new Uint8Array(await f.arrayBuffer());
  }
  const r = bringIn(given);
  if ("error" in r) return void toast(r.error);
  if (Object.keys(r.files).length > ARTIFACT_FILES) return void toast(`${Object.keys(r.files).length} files, over the limit of ${ARTIFACT_FILES}.`);
  if (r.missing.length) return void toast(`${plural(r.missing.length, "file")} missing: ${r.missing.slice(0, 3).join(", ")}${r.missing.length > 3 ? "…" : ""}.`);
  const out: Record<string, string> = {};
  for (const [p, b] of Object.entries(r.files)) out[p] = await base64(b);
  if (r.uploads.length) notes.push(`${plural(r.uploads.length, "picture or font", "pictures or fonts")} left on claude.ai.`);
  return { files: out, title: r.title, notes, filename: zip?.name };
}
const inflate = async (b: Uint8Array) => new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
export const base64 = (b: Uint8Array) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([b as BlobPart]));
  });
// Pick an HTML file, a .relic, a .zip, a .pptx, an .xlsx or a .csv, or (`folder`) a folder, or (`accept`) only a file of that kind,
// and read it (readArtifact).
const PICKED = ".html,.htm,.relic,.zip,.pptx,.xlsx,.xlsm,.csv,.tsv,text/html,application/zip,text/csv,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export function pickArtifact(cb: (got: ArtifactUpload) => void, folder = false, accept = PICKED) {
  const input = document.createElement("input");
  input.type = "file";
  if (folder) input.setAttribute("webkitdirectory", "");
  else input.accept = accept;
  input.addEventListener("change", async () => {
    const got = await readArtifact([...(input.files || [])]).catch(() => void toast("Couldn't read that file."));
    if (got) cb(got);
  });
  input.click();
}
// Whose signs a Sheet made here has its numbers in, and whose clock: this browser's.
const sheetPlace = () => {
  const at = Intl.DateTimeFormat().resolvedOptions();
  return { locale: navigator.language || at.locale, timeZone: at.timeZone };
};
// A new Sheet with nothing in it; agentbook opens on it.
export async function makeSheet(title: string) {
  const at = sheetPlace();
  const files = { [SHEET_JSON]: await base64(new TextEncoder().encode(shapeText(blankShape(at.locale, at.timeZone)))) };
  const res = await post<{ id: string; page?: PageRow }>("/api/pages/artifact", { files, title: title || "Untitled Sheet" });
  if (!res.ok) return;
  heardMade("page", res.data.page);
  location.hash = pageHref({ id: res.data.id });
}
// A new whiteboard with nothing on it; agentbook opens on it.
export async function makeBoard(title: string) {
  const name = title || "Untitled whiteboard";
  const files = { [BOARD_JSON]: await base64(new TextEncoder().encode(boardText(blankBoard(name).meta))) };
  const res = await post<{ id: string; page?: PageRow }>("/api/pages/artifact", { files, title: name });
  if (!res.ok) return;
  heardMade("page", res.data.page);
  location.hash = pageHref({ id: res.data.id });
}
// Upload one as a new artifact of yours, and open it.
export const uploadArtifact = (folder = false) => pickArtifact(importArtifact, folder);
export async function importArtifact({ files, title, notes }: ArtifactUpload) {
  const res = await post<{ id: string; page?: PageRow; kind?: "doc" | "dashboard"; title?: string; notes?: string[] }>("/api/pages/artifact", { files, title });
  if (!res.ok) return;
  if (res.data.kind) {
    toast([`Imported ${res.data.title}.`, ...(res.data.notes || []), ...notes].join(" "));
    if (res.data.page) heardMade("page", res.data.page);
    location.hash = res.data.kind === "doc" ? noteHref(res.data.id) : pageHref({ id: res.data.id });
    return;
  }
  const type = typeOfFiles(files);
  const slides = type === "slides" ? Object.keys(files).filter((f) => /^slides\/[^/]+\.html$/.test(f)).length : 0;
  toast([type === "sheet" || type === "whiteboard" || ((type === "design system" || files[RELIC_JSON]) && title) ? `Imported ${title || `the ${type === "sheet" ? "Sheet" : "whiteboard"}`}.` : `Imported ${slides ? plural(slides, "slide") : plural(Object.keys(files).length, "file")}.`, ...notes].join(" "));
  heardMade("page", res.data.page);
  location.hash = pageHref({ id: res.data.id });
}
// And one dropped on Artifacts.
export async function dropArtifact(list: File[]) {
  const got = await readArtifact(list).catch(() => void toast("Couldn't read that file."));
  if (got) await importArtifact(got);
}
