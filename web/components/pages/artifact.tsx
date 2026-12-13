// An artifact (design/artifacts.md): a page whose body is an HTML document of its own, with its files. Its Page tab
// is that document in a frame (server/api/artifacts.ts serves it under a link good for an hour, sandboxed, with no
// network but its own files); its Source tab, its files as text; Versions, what each version changed file by file,
// with a diff for each. Open shows it alone in a tab, Download gives its files, and its keepers upload new ones.
import { useEffect, useState } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { pageHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { Icon } from "../Icon.tsx";
import { DiffView } from "../thread/diff-view.tsx";
import type { PageRec } from "./pages.ts";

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
// with no network but its own files.
export function ArtifactFrame({ p, v = null }: { p: PageRec; v?: number | null }) {
  const { url, error } = useArtifactLink(p, v);
  if (error) return <p className="muted art-wait">{error}</p>;
  if (!url) return <p className="muted art-wait">Opening it…</p>;
  return <iframe className="art-frame" src={url} sandbox="allow-scripts" title={p.title} referrerPolicy="no-referrer" />;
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
  const key = `${p.id}@${p.version}/${path}`;
  useEffect(() => {
    let off = false;
    getJSON<{ files: FileRow[]; file: FileShown | null }>(`/api/pages/${enc(p.id)}/files?path=${enc(path)}`).then((r) => !off && r && setGot({ key, ...r }));
    return () => void (off = true);
  }, [key]);
  const files = got?.files || Object.entries(p.files || {}).map(([path, f]) => ({ path, size: f.size, type: f.type, text: true }));
  const f = got?.key === key ? got.file : null;
  const lines = f?.text != null ? f.text.split("\n") : null;
  return (
    <div className="pg-body art-src">
      <section className="card art-files">
        <h3>
          Files <small>{fileSize(files.reduce((n, x) => n + x.size, 0))}</small>
        </h3>
        {files.map((x) => (
          <button key={x.path} type="button" className={`art-file${x.path === path ? " is-on" : ""}`} onClick={() => setPath(x.path)}>
            <Icon name={x.text ? "code" : x.type.startsWith("image/") ? "image" : "file"} />
            <span>{x.path}</span>
            <small>{fileSize(x.size)}</small>
          </button>
        ))}
      </section>
      <section className="card art-text">
        <h3>
          {path}
          {f ? <small>{f.type.split(";")[0]}</small> : null}
        </h3>
        {!f ? (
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
