// A doc's versions, under its head: each with who wrote it and when, and one open, as it read then, what isn't in the doc
// now marked down its side; and Put back, which makes it the doc's words again as a version of yours. What someone wrote
// that was left out where two changes met is one of them, kept aside.
import { useEffect, useMemo, useState } from "react";
import { threadLabelled } from "../../lib/agents.ts";
import { getJSON, post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { joinBlocks, parseBlocks } from "../../lib/notes-md.ts";
import { agentOf, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { By } from "../../../plugin/shared/types.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { when } from "../groups/groups.ts";
import { docSrc } from "./rich.ts";
import { noteSave } from "./editor.tsx";
import { loadNote, setNote, useNote } from "./store.ts";
import type { NoteFull, NoteVersionRow } from "./store.ts";

const url = (n: NoteFull, more: string) => `/api/notes/${encodeURIComponent(n.id)}/${more}`;
const SHOWN = 12;

export function NoteVersions({ n, at }: { n: NoteFull; at: string }) {
  const me = useApp((s) => s.me?.username);
  const [list, setList] = useState<{ now: string | null; versions: NoteVersionRow[] } | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let on = true;
    void getJSON<{ now: string | null; versions: NoteVersionRow[] }>(url(n, "versions")).then((r) => on && r && setList(r));
    return () => void (on = false);
  }, [n.id, n.version, n.base]);
  const versions = list?.versions || [];
  const open = versions.find((v) => v.id === at);
  const rows = all ? versions : versions.slice(0, Math.max(SHOWN, versions.indexOf(open!) + 1));
  const who = (by: By) => (by.user ? (by.user === me ? "You" : `@${by.user}`) : (by.post && threadLabelled(threadRow(by.post))) || agentOf(by.agent).name);
  return (
    <section className="nt-vers" aria-label="Versions">
      <div className="nt-vers-h">
        <h3>Versions</h3>
        <button className="icon-btn" type="button" aria-label="Close" title="Close" onClick={() => setNote({ versions: null })}>
          <Icon name="x" />
        </button>
      </div>
      <ol>
        {rows.map((v) => (
          <li key={v.id}>
            <button type="button" className={v.id === at ? "is-on" : ""} aria-expanded={v.id === at} title={when(v.at)} onClick={() => setNote({ versions: v.id === at ? "" : v.id })}>
              {v.by.user ? <PersonAvatar who={v.by.user} size="av--xs" /> : <Avatar agent={v.by.agent!} size="av--xs" />}
              <b>v{v.v}</b>
              <span>{who(v.by)}</span>
              {v.id === list?.now ? <i className="ver-tag ver-tag--latest">Latest</i> : null}
              {v.aside ? <i className="ver-tag">Left out</i> : v.back !== undefined ? <i className="ver-tag">v{v.back} again</i> : v.accepted ? <i className="ver-tag">Suggestion</i> : v.merged ? <i className="ver-tag">Two changes</i> : null}
              <time>{agoText(v.at)}</time>
            </button>
            {v.id === at ? <NoteVersion n={n} v={v} latest={v.id === list?.now} /> : null}
          </li>
        ))}
      </ol>
      {rows.length < versions.length ? (
        <button className="btn btn--sm btn--line" type="button" onClick={() => setAll(true)}>
          All {versions.length}
        </button>
      ) : null}
    </section>
  );
}

// One, as it read. Its blocks that aren't in the doc now are marked, so what's only there is found at a glance.
function NoteVersion({ n, v, latest }: { n: NoteFull; v: NoteVersionRow; latest: boolean }) {
  const [was, setWas] = useState<{ title: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    void getJSON<{ title: string; text: string }>(url(n, `versions/${encodeURIComponent(v.id)}`)).then((r) => on && setWas(r));
    return () => void (on = false);
  }, [n.id, v.id]);
  const text = n.text;
  const runs = useMemo(() => {
    const key = (b: ReturnType<typeof parseBlocks>[number]) => joinBlocks([b]).trim();
    const now = new Set(parseBlocks(text).map(key));
    const out: { gone: boolean; blocks: ReturnType<typeof parseBlocks> }[] = [];
    for (const b of parseBlocks(was?.text || "")) {
      const gone = !now.has(key(b));
      if (out.at(-1)?.gone === gone) out.at(-1)!.blocks.push(b);
      else out.push({ gone, blocks: [b] });
    }
    return out.map((r) => ({ gone: r.gone, md: shown(n.id, joinBlocks(r.blocks)) }));
  }, [was, text, n.id]);
  if (!was) return <p className="muted nt-ver">Loading…</p>;
  const back = async () => {
    setBusy(true);
    await noteSave();
    const r = await post<{ version: number }>(url(n, "restore"), { version: v.id });
    setBusy(false);
    if (!r.ok) return;
    toast(`v${v.v} is back, as v${r.data.version}.`);
    setNote({ versions: "" });
    void loadNote();
  };
  return (
    <div className="nt-ver">
      <div className="nt-ver-b" tabIndex={0} role="region" aria-label={`v${v.v}`}>
        {was.title !== n.title ? <h4>{was.title}</h4> : null}
        {runs.map((r, i) => (
          <div key={i} className={r.gone ? "is-gone" : ""} title={r.gone ? "Not in the doc now" : undefined}>
            <Markdown text={r.md} />
          </div>
        ))}
      </div>
      {latest ? null : (
        <button className="btn btn--sm btn--dark" type="button" disabled={busy} title="Makes it the doc's words again, as a new version" onClick={() => void back()}>
          <Icon name="undo" />
          Put back
        </button>
      )}
    </div>
  );
}
// Its pictures are the doc's files; anything else of them (a figure, a video) is a link to it.
const shown = (id: string, md: string) =>
  md.replace(/(!?)\[([^\]\n]*)\]\((files\/[\w.-]+)[^)\n]*\)/g, (_, pic: string, alt: string, href: string) => `${pic && /\.(png|jpe?g|gif|webp|svg)$/i.test(href) ? "!" : ""}[${alt || href.slice(6)}](${docSrc(id, href)})`);
