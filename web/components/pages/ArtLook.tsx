// How an artifact would look with what's changed in it by hand and isn't saved yet (art-copy.ts): beside its files as they're
// typed in, as its editor's Preview, and each screen on a canvas's stage. It's in a frame, as it is on its page, but nothing
// that's done in it is kept: its rows are a copy (server/api/artifact-edit.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isRelicMessage } from "../../../plugin/shared/relic.ts";
import { typeOfPage } from "../../../plugin/shared/artifact-type.ts";
import { CANVAS_JSON } from "../../../plugin/shared/canvas.ts";
import { useKept } from "../../lib/frame-store.ts";
import { openWeb } from "../../lib/links.ts";
import { editorProps, frameTheme, tellFrame } from "../../lib/live-frames.ts";
import type { Said } from "../../lib/live-frames.ts";
import { useApp } from "../../lib/store.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import { toast } from "../../lib/toast.ts";
import type { ArtCopy } from "../../lib/types.ts";
import { alike, changed, fileAt, look, screenHash, screensIn } from "./art-copy.ts";
import type { Changes } from "./art-copy.ts";
import { query, useArtifactData } from "./artifact.tsx";
import { pageById } from "./pages.ts";
import type { PageRec } from "./pages.ts";
import { artEdit, useEdit } from "./state.ts";

/* ---------- a frame, and the next one ---------- */

// One is shown until the next has loaded, so nothing goes blank with each change. `hear`: what the one that's shown says.
function Frames({ p, src, title, small = false, ready, hear }: { p: PageRec; src: string; title: string; small?: boolean; ready?: (f: HTMLIFrameElement) => void; hear?: (m: Said, f: HTMLIFrameElement) => void }) {
  const kept = useKept(p.id);
  const box = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState<{ n: number; src: string }[]>([]);
  const n = useRef(0);
  useLayoutEffect(() => {
    if (src) setAll((had) => (had.at(-1)?.src === src ? had : [...had.slice(0, 1), { n: ++n.current, src }]));
  }, [src]);
  const now = useRef({ ready, hear });
  now.current = { ready, hear };
  useEffect(() => {
    const frames = () => [...(box.current?.children ?? [])] as HTMLIFrameElement[];
    const on = (e: MessageEvent) => {
      const f = frames().find((x) => x.contentWindow === e.source);
      if (!f || !isRelicMessage(e.data)) return;
      const m = e.data as Said;
      if (m.type === "ready") now.current.ready?.(f);
      if (f === frames()[0]) now.current.hear?.(m, f);
    };
    addEventListener("message", on);
    const off = onThemeChange(() => frames().forEach(frameTheme));
    return () => {
      removeEventListener("message", on);
      off();
    };
  }, []);
  if (kept === undefined) return null;
  const type = typeOfPage(p);
  const { onLoad, ...props } = { onLoad: undefined, ...editorProps(type) };
  return (
    <div ref={box} className="art-frames">
      {all.map((x) => (
        <iframe
          key={x.n} {...(!small && props)} name={kept} src={x.src} title={title} referrerPolicy="no-referrer" sandbox={type === "slides" ? "allow-scripts allow-modals" : "allow-scripts"}
          {...(small && { loading: "lazy", scrolling: "no", tabIndex: -1 })}
          onLoad={(e) => {
            if (!small) onLoad?.(e);
            setAll((all) => (all.length > 1 && all[1].n === x.n ? [x] : all));
          }}
        />
      ))}
    </div>
  );
}
const at = (url: string, path: string, more: Record<string, string>, hash = "") => {
  const to = new URL(fileAt(url, path));
  for (const [key, value] of Object.entries({ theme: effectiveTheme(), ...more })) to.searchParams.set(key, value);
  return `${to.href}${hash ? `#${encodeURIComponent(hash)}` : ""}`;
};

/* ---------- all of it ---------- */

// Where it's looked at: one of its files, a #name in that, and how far down.
interface Place {
  path: string;
  hash: string;
  y: number;
}
const HOME = "index.html";
// The one that somebody at this file means to see: null when the file isn't one that's seen by itself.
function placeOf(p: PageRec, file: string): Place | null {
  const type = typeOfPage(p);
  const html = /\.html?$/i.test(file);
  if (type === "canvas") return { path: HOME, hash: html && file !== HOME ? screenHash(file) : "", y: 0 };
  if (type === "slides") return html && /^slides\//.test(file) ? { path: HOME, hash: screenHash(file).slice(7), y: 0 } : null;
  return html && (type === "page" || type === "dashboard") ? { path: file, hash: "", y: 0 } : null;
}
export function ArtLook({ pid, files, file }: { pid: string; files: Record<string, string>; file: string }) {
  const p = useApp((s) => pageById(pid, s.data));
  const art = artEdit(useEdit(p))?.art;
  return p && art?.was ? <Shown p={p} art={art} files={files} file={file} /> : null;
}
function Shown({ p, art, files, file }: { p: PageRec; art: ArtCopy; files: Record<string, string>; file: string }) {
  const box = useRef<HTMLDivElement>(null);
  // On a small screen the package has it beside the files and hidden: then nothing is asked for.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new ResizeObserver(() => setSeen(!!box.current?.offsetWidth));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const here = useRef<Place>({ path: HOME, hash: "", y: 0 });
  const went = useRef({ file: "", times: 0 });
  if (went.current.file !== file) {
    const place = placeOf(p, file);
    went.current = { file, times: went.current.times + (place ? 1 : 0) };
    if (place) here.current = place;
  }
  const [got, setGot] = useState<{ src: string; error?: string; again?: boolean }>({ src: "" });
  const [tries, setTries] = useState(0);
  const changes = useSame(useMemo(() => changed(art.was!, files), [art.was, files]));
  useEffect(() => {
    if (!seen) return;
    let on = true;
    void look(p.id, changes).then((r) => {
      if (!on) return;
      const { path, hash, y } = here.current;
      // A page that's gone is the first one again.
      const there = files[path] !== undefined || path === HOME ? { path, hash, y } : { path: HOME, hash: "", y: 0 };
      if ("error" in r) setGot(({ src }) => ({ src, ...r }));
      else setGot({ src: at(r.url, there.path, there.y ? { y: String(there.y) } : {}, there.hash) });
    });
    return () => void (on = false);
  }, [p.id, art.base, changes, went.current.times, seen, tries]);
  const data = useArtifactData(p, null);
  const last = useRef(data);
  last.current = data;
  const tell = (f: HTMLIFrameElement) => last.current && tellFrame(f, { type: "data", data: last.current.data ?? null });
  useEffect(() => box.current?.querySelectorAll("iframe").forEach(tell), [data]);
  const hear = (m: Said, f: HTMLIFrameElement) => {
    if (m.type === "scroll") here.current.y = Number(m.y) || 0;
    if (m.type === "hash") here.current.hash = nameIn(m.hash);
    // Somebody went to another page of it, by a link.
    if (m.type === "ready" && String(m.at) !== here.current.path) here.current = { path: String(m.at), hash: nameIn(m.hash), y: 0 };
    if (m.type === "query") return void query(f, p, null, m);
    if ((m.type !== "open" && m.type !== "ask") || (navigator.userActivation && !navigator.userActivation.isActive)) return;
    if (m.type === "open") openWeb(m.url);
    else toast("Only the saved page can ask an agent.");
  };
  return (
    <div ref={box} className="art-look">
      {got.src ? <Frames p={p} src={got.src} title={p.title} ready={tell} hear={hear} /> : got.error ? null : <p className="muted art-wait">Opening…</p>}
      {got.error ? (
        <p className="art-wrong" role="alert">
          <span>{got.error}</span>
          {got.again ? (
            <button className="btn btn--line btn--sm" type="button" onClick={() => setTries(tries + 1)}>
              Try again
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
// The same object for as long as the same is in it.
function useSame(changes: Changes): Changes {
  const had = useRef(changes);
  if (!alike(had.current, changes)) had.current = changes;
  return had.current;
}
const nameIn = (hash: unknown) => {
  try {
    return decodeURIComponent(String(hash ?? ""));
  } catch {
    return "";
  }
};

/* ---------- a screen, on a canvas's stage ---------- */

// Its own scripts draw it, as on the canvas's page: in the version's files, until one that it may be made of is another.
// `files`: the canvas's, by now.
export function ScreenLook({ pid, path, title, files }: { pid: string; path: string; title: string; files: Record<string, string> }) {
  const p = useApp((s) => pageById(pid, s.data));
  const art = artEdit(useEdit(p))?.art;
  return p && art?.was ? <Screen p={p} art={art} path={path} title={title} files={files} /> : null;
}
function Screen({ p, art, path, title, files }: { p: PageRec; art: ArtCopy; path: string; title: string; files: Record<string, string> }) {
  const was = art.was!;
  // What it may be made of, which another screen isn't: it's loaded again when one of those is another.
  const screens = [...screensIn(was[CANVAS_JSON]), ...screensIn(art.files[CANVAS_JSON])];
  const its = (of: Record<string, string>) => Object.fromEntries(Object.entries(of).filter(([file]) => file === path || (file !== CANVAS_JSON && !screens.includes(file))));
  const made = useSame({ ...its(files), ...Object.fromEntries(Object.entries(art.others).map(([file, { sha }]) => [file, sha])) });
  const now = useRef({ url: art.url, changes: {} as Changes });
  now.current = { url: art.url, changes: changed(its(was), its(files)) };
  const [src, setSrc] = useState("");
  useEffect(() => {
    let on = true;
    const { url, changes } = now.current;
    if (!Object.keys(changes).length) setSrc(at(url, path, {}));
    else void look(p.id, changes).then((r) => on && "url" in r && setSrc(at(r.url, path, {})));
    return () => void (on = false);
  }, [p.id, path, made]);
  return <Frames p={p} src={src} title={title} small />;
}
