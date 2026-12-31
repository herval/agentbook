// What an @ names in a doc's words: an agent or a thread to ask, and a page, a widget on one, a note or a workspace. The list
// that @ opens there, and which tokens in the words are names (editor.tsx's noteChip says what each looks like).
import { useMemo, useRef } from "react";
import type { ReactNode } from "react";
import type { DocName, DocNames } from "@open-relics/react/editor";
import { agentName, threadName, wsWhere } from "../../lib/agents.ts";
import { pageWhat } from "../../lib/artifacts.ts";
import { esc, reEsc } from "../../lib/format.ts";
import { MachineChip } from "../../lib/mentions.tsx";
import { agentOf, getApp, useApp } from "../../lib/store.ts";
import type { AgentRow, Thread } from "../../lib/types.ts";
import { Avatar, ThingFace } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { noteAgents, noteAskArm, noteChip, noteThreads } from "./editor.tsx";
import { mentionRows, namedStyle, slug, styleProp } from "./html.ts";
import type { Named } from "./html.ts";

// What may be one, with its @: as notes-md.ts has them.
const LIKE = /@(?:(?:ws|note|group|task):[a-z0-9][a-z0-9-]*|[a-z0-9][\w-]*(?:\/[\w.-]*\w)?)(?![\w/-])/i;
const ALL = new RegExp(`(?<=^|[\\s(])${LIKE.source}`, "gi");

const WIDGET_ICON: Record<string, string> = { metric: "bars", chart: "trend", table: "grid", list: "lines", tasks: "tasks", note: "lines", doc: "lines", link: "link", options: "lines" };
// The typed words of `q`, bold where they start a word of `s` (as HTML).
const boldWords = (q: string) => (s: string) => {
  let out = esc(s);
  for (const x of q.split(/\s+/).filter(Boolean)) out = out.replace(new RegExp(`(^|[\\s_,(:/.-])(${reEsc(esc(x))})`, "i"), "$1<b>$2</b>");
  return out;
};
function row(face: ReactNode, name: string, q: string, more: ReactNode, x?: Named, beside?: ReactNode) {
  const words = <span className="mp-name" dangerouslySetInnerHTML={{ __html: boldWords(q)(name) }} />;
  return (
    <span className="mp-row nb-row" style={x && styleProp(namedStyle(x))}>
      {face}
      <span className="mp-t">
        {beside ? (
          <span className="mp-line">
            {words}
            {beside}
          </span>
        ) : (
          words
        )}
        <small>{more}</small>
      </span>
    </span>
  );
}
const faceOf = (agent: string | null | undefined) => (
  <span className="mp-k mp-k--av">
    <Avatar agent={agent} />
  </span>
);
const iconOf = (name: IconName) => (
  <span className="mp-k">
    <Icon name={name} />
  </span>
);
function namedRow(x: Named, q: string): DocName {
  const { p, w, ws, note } = x;
  if (note) return { name: `note:${note.id}`, label: note.title, row: row(<ThingFace kind="note" of={note} className="mp-k mp-k--page" />, note.title, q, `Doc${note.mine === false ? ` · @${note.owner_name}'s` : ""}${note.start ? ` · ${note.start}` : ""}`, x) };
  if (ws) return { name: `ws:${ws.id}`, label: ws.name, row: row(iconOf(ws.repo ? "repo" : "folder"), ws.name, q, `Workspace${wsWhere(ws) ? ` · ${wsWhere(ws).split("\n")[0]}` : ""}`, x) };
  if (!w) return { name: p!.id, label: p!.title, row: row(<ThingFace kind="page" of={p!} className="mp-k mp-k--page" />, p!.title, q, pageWhat(p!), x) };
  const on = (
    <>
      <span className="mp-pg">
        <ThingFace kind="page" of={p!} inline /> {p!.title}
      </span>
      <code>{w.id}</code>
    </>
  );
  return { name: `${p!.id}/${w.id}`, label: w.title || w.id, row: row(iconOf((WIDGET_ICON[w.type] || "lines") as IconName), w.title || w.id, q, on, x) };
}
// Who a name in the list is, for those that can be asked.
const asks = new WeakMap<DocName, { a?: AgentRow; s?: Thread }>();
// An agent or a thread to ask, then the pages, widgets, notes and workspaces it can name, as a message's @ does.
function find(q: string): DocName[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (hay: string) => words.every((w) => hay.toLowerCase().includes(w));
  const who = (x: { a?: AgentRow; s?: Thread }, one: DocName) => {
    asks.set(one, x);
    return one;
  };
  return [
    ...noteAgents()
      .filter((a) => hit(`${a.name} ${agentName(a.id)}`))
      .map((a) => {
        const at = a.machine || getApp().data?.machine;
        return who({ a }, { name: slug(a.name), label: a.name, row: row(faceOf(a.id), a.name, "", "In a new thread", undefined, at ? <MachineChip name={at} /> : null) });
      }),
    ...noteThreads()
      .filter((s) => hit(`${s.label} ${s.title || ""} ${agentOf(s.agent).name}`))
      .map((s) => who({ s }, { name: slug(s.label), label: threadName(s), row: row(faceOf(s.agent), `@${threadName(s)}`, "", s.title || "") })),
    ...mentionRows(q, null).map((x) => namedRow(x, q)),
  ];
}

// The same for as long as each name in the words is what it was: a page that's called otherwise, or an agent that's gone, is
// drawn again.
export function useNames(text: string): DocNames {
  const toks = useMemo(() => [...new Set([...text.matchAll(ALL)].map(([tok]) => tok.slice(1)))], [text]);
  const now = useApp(() => JSON.stringify(toks.map(noteChip)));
  const known = useRef({ chips: new Map<string, string | null>(), n: 0 }).current;
  useMemo(() => {
    const chips = JSON.parse(now) as (string | null)[];
    if (toks.some((tok, i) => known.chips.has(tok) && known.chips.get(tok) !== chips[i])) known.n++;
    toks.forEach((tok, i) => known.chips.set(tok, chips[i]));
  }, [toks, now, known]);
  return useMemo(
    () => ({
      like: LIKE,
      has: (tok) => noteChip(tok) !== null,
      find,
      label: "Ask an agent or a thread, or name a note, a page or a workspace",
      // On a line, an agent can be asked there; in a table's cell, it's only named.
      picked(one, { id, cell }) {
        const who = asks.get(one);
        if (who && !cell) noteAskArm(id, who);
      },
    }),
    [known.n],
  );
}
