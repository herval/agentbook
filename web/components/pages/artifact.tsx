// An artifact (design/artifacts.md): a page whose body is an HTML document of its own, with its files. Its Page tab
// is that document in a frame (server/api/artifacts.ts serves it under a link good for an hour, sandboxed, with no
// network but its own files); its Source tab, its files as text; Versions, what each version changed file by file,
// with a diff for each. Open shows it alone in a tab, Download gives its files, and its keepers upload new ones.
import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { plural, webUrl } from "../../lib/format.ts";
import { pageHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import { toast } from "../../lib/toast.ts";
import { Icon } from "../Icon.tsx";
import { DiffView } from "../thread/diff-view.tsx";
import { askPage } from "./grid.tsx";
import type { PageRec } from "./pages.ts";
import { usePageUi } from "./state.ts";

const enc = encodeURIComponent;
const ARTIFACT_FILES = 64;
const ARTIFACT_BYTES = 8 * 1024 * 1024;
export const isArtifact = (p: { kind?: string } | null | undefined) => p?.kind === "artifact";
export const fileSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace(/\.0$/, "")} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
export const artifactSize = (p: PageRec) => Object.values(p.files || {}).reduce((n, f) => n + f.size, 0);

// Its link for a version (the one it's at, by default), asked for again when it gets a new one, so a frame open on
// it shows what an agent just wrote.
function useArtifactLink(p: PageRec, v: number | null): { url: string | null; error: string | null } {
  const [got, setGot] = useState<{ key: string; url: string | null; error: string | null }>({ key: "", url: null, error: null });
  const key = `${p.id}@${v || p.version}`;
  useEffect(() => {
    let off = false;
    fetch(`/api/pages/${enc(p.id)}/artifact${v ? `?v=${v}` : ""}`)
      .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
      .then(({ ok, body }) => !off && setGot({ key, url: ok ? body.url : null, error: ok ? null : body.error || "It didn't open." }))
      .catch(() => !off && setGot({ key, url: null, error: "It didn't open." }));
    return () => void (off = true);
  }, [key]);
  return got.key === key ? got : { url: null, error: null };
}

// The artifact itself, in a frame that fills the view under its head: its scripts run, but in no site's origin and
// with no network but its own files. It opens in agentbook's theme, at the #name the address has (?in=), and is
// told of each change of theme; a #name it goes to goes in the address, so a link to the page opens it there.
export function ArtifactFrame({ p, v = null }: { p: PageRec; v?: number | null }) {
  const { url, error } = useArtifactLink(p, v);
  const ref = useRef<HTMLIFrameElement>(null);
  const data = useArtifactData(p, v);
  const part = useApp((s) => (s.route.name === "page" && s.route.id === p.id ? s.route.in || null : null));
  useBridge(ref, p, v, data);
  useEffect(() => onThemeChange(() => ref.current?.contentWindow?.postMessage({ agentbook: 1, type: "theme", theme: effectiveTheme() }, "*")), []);
  // Where it opens is fixed when its link comes: a later #name of its own is its frame's, not a new load.
  const src = useRef<{ url: string; src: string } | null>(null);
  if (url && src.current?.url !== url) src.current = { url, src: `${url}?theme=${effectiveTheme()}${part ? `#${enc(part)}` : ""}` };
  if (error) return <p className="muted art-wait">{error}</p>;
  if (!url || !src.current) return <p className="muted art-wait">Opening it…</p>;
  return <iframe ref={ref} className="art-frame" src={src.current.src} sandbox="allow-scripts" title={p.title} referrerPolicy="no-referrer" />;
}
// Its #name, in agentbook's address as ?in=<name> (replacing the address, not adding to its history: Back leaves the
// page, as it does from any other).
function keepPart(p: PageRec, v: number | null, hash: string) {
  if (v) return;
  const name = decodeURIComponent(String(hash || "")).slice(0, 200);
  const [path, qs = ""] = location.hash.split("?");
  if (!path.startsWith(`#/pages/${enc(p.id)}`)) return;
  const q = new URLSearchParams(qs);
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
// it, a question for its agents or a link to open. What it's told: its data, whenever that changes.
function useBridge(ref: { current: HTMLIFrameElement | null }, p: PageRec, v: number | null, data: { data?: unknown } | undefined) {
  const now = useRef({ p, v, data });
  now.current = { p, v, data };
  const tell = () => {
    const d = now.current.data;
    if (d) ref.current?.contentWindow?.postMessage({ agentbook: 1, type: "data", data: d.data ?? null }, "*");
  };
  useEffect(tell, [data]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const f = ref.current;
      const m = e.data;
      if (!f || e.source !== f.contentWindow || !m || m.agentbook !== 1 || typeof m.type !== "string") return;
      const { p, v } = now.current;
      if (m.type === "ready" || m.type === "hash") keepPart(p, v, String(m.hash ?? ""));
      if (m.type === "hash") return;
      if (m.type === "ready") return tell();
      if (m.type === "query") return void query(f, p, v, m);
      if (navigator.userActivation && !navigator.userActivation.isActive) return;
      if (m.type === "open") {
        const url = webUrl(String(m.url || ""));
        if (url) window.open(url, "_blank", "noopener,noreferrer");
      }
      if (m.type === "ask" && !v) askPage(p.id, String(m.text || "").trim().slice(0, 4000));
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);
}
// agentbook.query(params): its live routine runs with those params, and its answer is the routine's data.
async function query(f: HTMLIFrameElement, p: PageRec, v: number | null, m: { id?: unknown; params?: unknown }) {
  const reply = (x: object) => f.contentWindow?.postMessage({ agentbook: 1, type: "answer", id: m.id, ...x }, "*");
  if (v && v !== p.version) return reply({ error: "Only the artifact as it is asks its routine." });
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
  const open = async () => {
    const r = await getJSON<{ url: string }>(`/api/pages/${enc(p.id)}/artifact`);
    if (r?.url) window.open(r.url, "_blank", "noopener,noreferrer");
    else toast("It didn't open.");
  };
  const replace = () =>
    pickArtifact(async (files) => {
      setBusy(true);
      const res = await post<{ version: number; changed?: boolean }>(`/api/pages/${enc(p.id)}/files`, { files });
      setBusy(false);
      if (res.ok) toast(res.data.changed ? `Saved as v${res.data.version}.` : "Those are the files it has: nothing changed.");
    });
  return (
    <>
      <button className="icon-btn pg-act" type="button" aria-label="Open it alone" title="Open it alone, in a tab of its own" onClick={open}>
        <Icon name="external" />
      </button>
      <a className="icon-btn pg-act" href={`/api/pages/${enc(p.id)}/download`} aria-label="Download it" title={Object.keys(p.files || {}).length > 1 ? "Download its files, as a .zip" : "Download it, as an .html file"}>
        <Icon name="download" />
      </a>
      {p.can_edit && !p.archived ? (
        <button className="btn pg-upload" type="button" disabled={busy} title="Upload new files for it (all of them: an HTML file, or the folder with its index.html), as a new version" onClick={replace}>
          <Icon name="share" />
          <span className="pg-edit-t">{busy ? "Uploading…" : "Upload"}</span>
        </button>
      ) : null}
    </>
  );
}

/* ---------- its Source tab ---------- */

type FileRow = { path: string; size: number; type: string; text: boolean };
type FileShown = { path: string; size: number; type: string; text?: string | null; binary?: boolean; big?: boolean };

export function SourceTab({ p }: { p: PageRec }) {
  const [path, setPath] = useState("index.html");
  const [got, setGot] = useState<{ key: string; files: FileRow[]; file: FileShown | null } | null>(null);
  // By hand (its owner and contributors): the file being changed, from the version it was opened at.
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

// An HTML file, or a folder with its index.html (its files under it, by their path there), read as base64 for the
// server: null (and a toast) when it can't be one.
export async function readArtifact(list: File[]): Promise<Record<string, string> | null> {
  const files = list.filter((f) => !f.name.startsWith("."));
  const rel = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
  const inFolder = files.some((f) => rel(f).includes("/"));
  // A folder's files are under its name: their paths start after it.
  const pathOf = (f: File) => (inFolder ? rel(f).split("/").slice(1).join("/") : f.name);
  const html = files.filter((f) => /\.html?$/i.test(f.name));
  // One HTML file picked alone (or with others, but none named index.html) is its index.html.
  const named = new Map<string, File>();
  if (!inFolder && html.length === 1 && !files.some((f) => f.name === "index.html")) named.set("index.html", html[0]);
  for (const f of files) if (!(named.get("index.html") === f)) named.set(pathOf(f), f);
  const paths = [...named.keys()].filter((p) => p && !p.split("/").some((x) => x.startsWith(".") || x === "node_modules"));
  if (!paths.includes("index.html")) return void toast("An artifact needs an index.html: pick an HTML file, or the folder it's in.");
  if (paths.length > ARTIFACT_FILES) return void toast(`An artifact holds up to ${ARTIFACT_FILES} files; that's ${paths.length}.`);
  const bytes = paths.reduce((n, p) => n + named.get(p).size, 0);
  if (bytes > ARTIFACT_BYTES) return void toast(`That's ${fileSize(bytes)}, over the 8 MB an artifact may hold.`);
  const out: Record<string, string> = {};
  for (const p of paths) out[p] = await base64(named.get(p));
  return out;
}
const base64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
// Pick an HTML file, or (`folder`) a folder, and read it (readArtifact).
export function pickArtifact(cb: (files: Record<string, string>) => void, folder = false) {
  const input = document.createElement("input");
  input.type = "file";
  if (folder) input.setAttribute("webkitdirectory", "");
  else input.accept = ".html,.htm,text/html";
  input.addEventListener("change", async () => {
    const files = await readArtifact([...(input.files || [])]);
    if (files) cb(files);
  });
  input.click();
}
// Upload one as a new artifact of yours, and open it.
export async function uploadArtifact(folder = false) {
  pickArtifact(async (files) => {
    const res = await post<{ id: string }>("/api/pages/artifact", { files });
    if (!res.ok) return;
    toast(`Uploaded ${plural(Object.keys(files).length, "file")}. It's private until you share it.`);
    location.hash = pageHref({ id: res.data.id });
  }, folder);
}
