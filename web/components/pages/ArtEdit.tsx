// An artifact while it's edited by hand: a page's words where they are, a canvas's screens and notes, and the files of any of
// them as text, in the editors of @open-relics/react. They're over a copy of its texts (art-copy.ts), which is saved as one
// version. What isn't text stays where it is, and is asked for from there; nothing of it runs in here but what its preview
// and a canvas's screens show, in frames (ArtLook.tsx).
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Host } from "@open-relics/react";
import type { RelicEditorProps } from "@open-relics/react/editor";
import { mb } from "../../../plugin/shared/artifacts.ts";
import { typeOfPage } from "../../../plugin/shared/artifact-type.ts";
import type { PageType } from "../../../plugin/shared/artifact-type.ts";
import { DESIGN_JSON } from "../../../plugin/shared/design-system.ts";
import { MODEL_JSON } from "../../../plugin/shared/model.ts";
import { useMedia } from "../../lib/chrome.ts";
import type { Editors } from "../../lib/editors.ts";
import { openWeb } from "../../lib/links.ts";
import { onHello } from "../../lib/live.ts";
import { useMayOpen } from "../../lib/open-theirs.ts";
import { useApp } from "../../lib/store.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import type { ArtEdit as Edit } from "../../lib/types.ts";
import { AskToOpen } from "../AskToOpen.tsx";
import { WithEditors } from "../WithEditors.tsx";
import { theirCode } from "./artifact.tsx";
import { ArtLook, ScreenLook } from "./ArtLook.tsx";
import { artEdit, editOf } from "./state.ts";
import { catchUp, changeCopy, fileAt, FIRST, looksGone, openArt, refused, relink, textPath } from "./art-copy.ts";
import type { PageRec } from "./pages.ts";

export function ArtEdit({ p, e }: { p: PageRec; e: Edit }) {
  const on = theirCode(p);
  return useMayOpen(on) ? <Opened p={p} e={e} /> : <AskToOpen on={on!} who={p.owner} what="page" />;
}
function Opened({ p, e }: { p: PageRec; e: Edit }) {
  const { was, base, until, error, others, as } = e.art;
  const pid = p.id;
  const now = p.files_v ?? p.version;
  const old = !!was && now > base;
  useEffect(() => {
    if (old) void catchUp(pid);
  }, [pid, old, now]);
  // Looked at each minute, as a computer that sleeps for an hour has none of its timers go on.
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => Date.parse(until) - Date.now() < 5 * 60e3 && void relink(pid), 60e3);
    return () => clearInterval(timer);
  }, [pid, until]);
  useEffect(
    () =>
      onHello(() => {
        looksGone();
        void relink(pid);
      }),
    [pid],
  );
  if (error)
    return (
      <p className="muted art-wait" role="alert">
        {error}{" "}
        <button className="btn btn--line btn--sm" type="button" onClick={() => void openArt(pid)}>
          Try again
        </button>
      </p>
    );
  if (!was) return <p className="muted art-wait">Opening…</p>;
  const first = FIRST[as];
  if (first && was[first] === undefined)
    return (
      <p className="muted art-wait" role="alert">
        {others[first]?.size > 2 * 1024 * 1024 ? `${first} is ${mb(others[first].size)}, and only files up to 2 MB can be edited here.` : `${first} isn't UTF-8 text, so the editor can't open the ${typeOfPage(p)}.`}
      </p>
    );
  return <WithEditors kind={as}>{(editors) => <Editor p={p} e={e} editors={editors} />}</WithEditors>;
}

// Those whose own file the package has no reader for.
const OWN: Partial<Record<PageType, string>> = { "design system": DESIGN_JSON, "3D model": MODEL_JSON };
// A canvas has its screens drawn without their scripts where agentbook's own viewer has no more than two of them at once.
const SMALL = "(max-width: 720px), (max-width: 960px) and (max-height: 480px), (pointer: coarse)";
function Editor({ p, e, editors: { RelicEditor, Refused } }: { p: PageRec; e: Edit; editors: Editors }) {
  const { as, at, files, was, others, home } = e.art;
  const pid = p.id;
  const type = typeOfPage(p);
  const theme = useSyncExternalStore(onThemeChange, effectiveTheme);
  const me = useApp((s) => s.me?.username);
  const small = useMedia(SMALL);
  const host = useMemo<Host>(() => {
    const assets = Object.keys(others);
    return {
      paths: [...Object.keys(was!), ...assets],
      assetUrl(path) {
        // A picture may be named without its ending, and a file that an app was given (_blob/<its id>) isn't one of these.
        const its = others[path] ?? others[/^_blob\/[^./]+$/.test(path) ? assets.find((x) => x.startsWith(`${path}.`)) ?? "" : ""];
        return its?.url ?? (/^_blob\/[\da-f]{32}$/.test(path) ? fileAt(home, path) : undefined);
      },
      openLink: openWeb,
      ...(as === "canvas" && !small && {
        renderFrame: (frame) => (frame.kind === "canvas" ? <ScreenLook pid={pid} path={frame.path} title={frame.title} files={frame.files as Record<string, string>} /> : undefined),
      }),
    };
  }, [pid, as, was, others, home, small]);
  const own = as === "files" ? OWN[type] : undefined;
  const readers = useMemo(() => (own ? [{ marker: own, Component: () => null }] : undefined), [own]);
  // A Sheet and a whiteboard are their rows, not what their files say.
  const preview = useMemo<RelicEditorProps["preview"]>(() => (type === "sheet" || type === "whiteboard" ? null : (files, file) => <ArtLook pid={pid} files={files as Record<string, string>} file={file} />), [pid, type]);
  const onChange: RelicEditorProps["onChange"] = (given) => {
    const files = given as Record<string, string>;
    const now = artEdit(editOf(p));
    // What's typed last may come just after the edit has ended.
    if (!now) return;
    const why = refused(now.art, files);
    if (why) throw new Refused(why);
    changeCopy(pid, { files });
  };
  return (
    <div className="art-ed" inert={e.saving}>
      <RelicEditor as={as} at={at} files={files} host={host} readers={readers} isText={textPath} preview={preview} theme={theme} user={me} onChange={onChange} onHeld={(held) => changeCopy(pid, { held: { ...held } })} />
    </div>
  );
}
