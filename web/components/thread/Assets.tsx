// What a thread made, beside its conversation (the Workbench's Assets tab), newest first: what it sent you (its files
// and the pictures in its replies), what it created or changed that isn't code (pictures, video, pages, documents,
// data, in its folder or outside it: its Changes' files), and the pictures it saw (the screenshots it took, the
// images it read). Each opens in the viewer, a picture as itself; its code stays in Changes, a click away.
import { useEffect, useState } from "react";
import { tildeOn } from "../../lib/agents.ts";
import { agoText, plural } from "../../lib/format.ts";
import { isImage } from "../../lib/markdown.ts";
import type { ChangedFile, Changes, Step, ThreadDetail } from "../../lib/types.ts";
import { openPeek, openShot, peekSrc, peekUrl, shotsOf } from "../../lib/viewer.ts";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { FileChip, fileData, openOnClick } from "./FileChip.tsx";

const SEEN = 12; // the pictures it saw, its latest, until you ask for all
const THUMBS = 24; // pictures it made shown as themselves; the rest as rows

// Code, by its name: what Changes is for. Everything else it made is an asset.
const CODE = /\.(m?[jt]sx?|c[jt]s|py|go|rs|rb|java|kts?|swift|c|cc|cpp|h|hpp|cs|php|sh|bash|zsh|fish|ps1|css|scss|sass|less|sql|ya?ml|toml|ini|lock|json|jsonc|xml|gradle|vue|svelte|astro|lua|pl|r|scala|clj|exs?|erl|hs|dart|tf|proto|mk|cfg|conf|patch|diff)$/i;
const CODE_NAMES = /(^|\/)(Makefile|Dockerfile|Gemfile|Rakefile|Procfile|\.[\w.-]*(rc|ignore)|\.env[\w.-]*)$/;
export const isCode = (p: string) => CODE.test(p) || CODE_NAMES.test(p);

const baseName = (p: string) => p.split("/").filter(Boolean).pop() || p;
const folderOf = (p: string) => p.split("/").slice(0, -1).join("/");
function iconOf(p: string): IconName {
  if (isImage(p)) return "image";
  if (/\.(mp4|mov|webm|m4v|mkv|mp3|wav|m4a|aac|ogg|flac)$/i.test(p)) return "play";
  if (/\.html?$/i.test(p)) return "globe";
  if (/\.(md|mdx|txt|rtf|pdf|docx?|pages)$/i.test(p)) return "note";
  return "file";
}

// A picture it made, as itself: its machine says where its bytes are (read.file's peek), then it loads from there.
function PeekThumb({ post, path }: { post: string; path: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let on = true;
    fetch(peekSrc(post, path))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => on && d?.peek && setSrc(peekUrl(d.peek)))
      .catch(() => {});
    return () => void (on = false);
  }, [post, path]);
  return src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <span className="as-ph" />;
}

function MadeRow({ s, f }: { s: ThreadDetail; f: ChangedFile }) {
  const dir = folderOf(f.path);
  return (
    <li>
      <button type="button" className="as-row" data-asset={f.path} title={f.path} onClick={() => openPeek(s.id, f.path)}>
        <Icon name={iconOf(f.path)} />
        <span className="as-name">
          <b>{baseName(f.path)}</b>
          {dir && <small>{tildeOn(s.machine, dir)}</small>}
        </span>
        <span className="as-how">{f.kind === "create" ? "new" : "changed"}</span>
        {f.at && <time>{agoText(f.at)}</time>}
      </button>
    </li>
  );
}

export function AssetsPane({ s, chg, steps, toChanges }: { s: ThreadDetail; chg: Changes | null; steps: Step[]; toChanges: () => void }) {
  const [allSeen, setAllSeen] = useState(false);
  const newest = (a?: string | null, b?: string | null) => String(b || "").localeCompare(String(a || ""));
  const sent = (s.files || []).filter((f) => f.from === "agent" && !f.pending).sort((a, b) => newest(a.at, b.at));
  const sentPics = sent.filter((f) => isImage(f.name));
  const sentFiles = sent.filter((f) => !isImage(f.name));
  const changed = (chg?.files || []).filter((f) => f.kind !== "delete" && f.kind !== "gone");
  const made = changed.filter((f) => !isCode(f.path)).sort((a, b) => newest(a.at, b.at));
  const code = changed.length - made.length;
  const madePics = made.filter((f) => isImage(f.path) && !f.elsewhere).slice(0, THUMBS);
  const madeRows = made.filter((f) => !madePics.includes(f));
  const seen = shotsOf(s.id, steps).reverse();
  const seenShown = allSeen ? seen : seen.slice(0, SEEN);
  if (!sent.length && !made.length && !seen.length)
    return (
      <div className="pv-none">
        <Icon name="image" />
        <p>Nothing yet. The files and pictures it makes or sends show here{code ? `; its ${plural(code, "code file")} are in Changes` : ""}.</p>
        {code > 0 && (
          <button type="button" className="btn btn--line btn--sm" onClick={toChanges}>
            Changes
          </button>
        )}
      </div>
    );
  return (
    <div className="assets">
      {sent.length > 0 && (
        <section className="as-sec" data-assets="sent">
          <h3>
            Sent to you <span className="muted">{sent.length}</span>
          </h3>
          {sentPics.length > 0 && (
            <div className="as-grid" data-file-set>
              {sentPics.map((f) => (
                <a key={f.id} className="as-pic" href={`/api/files/${f.id}`} target="_blank" rel="noopener" title={f.title || f.name} {...fileData({ ...f, post: s.id })} onClick={openOnClick}>
                  <img src={`/api/files/${f.id}`} alt="" loading="lazy" decoding="async" />
                </a>
              ))}
            </div>
          )}
          {sentFiles.length > 0 && (
            <div className="files-row as-files" data-file-set>
              {sentFiles.map((f) => (
                <FileChip key={f.id} f={{ ...f, post: s.id }} />
              ))}
            </div>
          )}
        </section>
      )}
      {(made.length > 0 || code > 0) && (
        <section className="as-sec" data-assets="made">
          <h3>
            Created or changed <span className="muted">{made.length}</span>
          </h3>
          {madePics.length > 0 && (
            <div className="as-grid">
              {madePics.map((f) => (
                <button key={f.path} type="button" className="as-pic" data-asset={f.path} title={f.path} onClick={() => openPeek(s.id, f.path)}>
                  <PeekThumb post={s.id} path={f.path} />
                  <span>{baseName(f.path)}</span>
                </button>
              ))}
            </div>
          )}
          {madeRows.length > 0 && (
            <ul className="as-rows">
              {madeRows.map((f) => (
                <MadeRow key={f.path} s={s} f={f} />
              ))}
            </ul>
          )}
          {code > 0 && (
            <button type="button" className="as-code" onClick={toChanges}>
              {made.length ? "And its" : "Its"} {plural(code, "code file")}, in Changes
              <Icon name="next" />
            </button>
          )}
        </section>
      )}
      {seen.length > 0 && (
        <section className="as-sec" data-assets="seen">
          <h3>
            Pictures it saw <span className="muted">{seen.length}</span>
          </h3>
          <div className="as-grid">
            {seenShown.map((f) => (
              <a
                key={f.id}
                className="as-pic"
                href={f.url}
                target="_blank"
                rel="noopener"
                data-shot={f.id}
                title={f.title}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                  e.preventDefault();
                  openShot(s.id, f.id, steps);
                }}
              >
                <img src={f.url} alt="" loading="lazy" decoding="async" />
                <span>{f.meta}</span>
              </a>
            ))}
          </div>
          {seen.length > seenShown.length && (
            <button type="button" className="as-code" onClick={() => setAllSeen(true)}>
              Show {seen.length - seenShown.length} more
            </button>
          )}
        </section>
      )}
    </div>
  );
}

