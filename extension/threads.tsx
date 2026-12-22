// The top of the panel: the account behind the mascot, and which thread is in the panel. The name opens every thread
// Chrome can use, the ones that need the person first; picking one brings it in, on the page in front. The box finds
// them by name here, and by what's in them on the server: a pull request, or anything someone said.
import { useContext } from "react";
import type { BrowserFound, BrowserHome } from "../plugin/shared/browser.ts";
import { prAsked } from "../plugin/shared/prs.ts";
import { threadName } from "../web/lib/agents.ts";
import { ago } from "../web/lib/format.ts";
import { plainMentions } from "../web/lib/mentions.tsx";
import { searchWords } from "../web/lib/search.ts";
import { Avatar } from "../web/components/Avatar.tsx";
import { MenuPick } from "../web/components/MenuPick.tsx";
import type { MenuRow } from "../web/components/MenuPick.tsx";
import { Icon } from "../web/components/Icon.tsx";
import { Marked } from "../web/components/Marked.tsx";
import { Kit } from "./kit.tsx";
import { Edition, icon } from "./theme.ts";

type Thread = BrowserHome["threads"][number];
type Found = BrowserFound["threads"][number];
const sections: { label: string; state: Thread["state"] }[] = [
  { label: "Needs you", state: "needs" }, { label: "Working", state: "working" }, { label: "Earlier", state: undefined },
];
const groups: { label: string; has: (t: Found) => boolean }[] = [
  { label: "Pull request", has: (t) => !!t.pr }, { label: "More threads", has: (t) => !t.pr && !t.hit }, { label: "In messages", has: (t) => !t.pr && !!t.hit },
];
// What to mark in the words around a match: a pull request's number as people write one, or the words typed.
function termsOf(typed: string) {
  const pr = prAsked(typed);
  return (pr ? ["#", "/pull/", "pr ", "pull request "].map((x) => x + pr.number) : searchWords(typed)).map((w) => ({ w, typos: 0 }));
}
const archived = <span className="cp-arch" role="img" aria-label="Archived" title="Archived"><Icon name="archive" /></span>;
const dot = (state: Thread["state"]) => state === "working" ? "active" : state === "needs" && state;

export function Top({ home, host, thread, off, select, search, open, disconnect, refresh }: {
  home: BrowserHome; host: string; thread?: Pick<Thread, "id" | "title" | "agent" | "state">; off: boolean;
  select: (id?: string) => void; search: (typed: string) => Promise<Found[]>; open: () => void; disconnect: () => void; refresh: () => void;
}) {
  const theme = useContext(Edition);
  const rowOf = (t: Found, hit?: MenuRow["sub"]): MenuRow => {
    const title = plainMentions(t.title), sub = [threadName(t), t.where].filter(Boolean).join(" · ");
    return { value: t.id, text: title, find: title + " " + sub, sub: hit || sub, note: t.archived ? <>{archived}{ago(t.updated)}</> : ago(t.updated), face: <Avatar agent={t.agent} size="av--sm" on={dot(t.state)} />, on: t.id === thread?.id, off };
  };
  const rows: MenuRow[] = [{ value: "", text: "New thread", face: <Icon name="plus" />, off }];
  for (const { label, state } of sections) {
    const list = home.threads.filter((t) => (t.state === "done" ? undefined : t.state) === state);
    if (list.length) rows.push({ divider: label }, ...list.map((t) => rowOf(t)));
  }
  const find = async (typed: string) => {
    const found = await search(typed);
    const terms = termsOf(typed);
    return groups.flatMap(({ label, has }) => [{ divider: label }, ...found.filter(has).map((t) => {
      const hit = t.pr ? ["#" + t.pr.number, t.pr.title].filter(Boolean).join(" ") : t.hit && plainMentions(t.hit);
      return rowOf(t, hit && <span className="cp-hit"><Marked text={hit} terms={terms} /></span>);
    })]);
  };
  return <Kit as="header" className="cp-top">
    <MenuPick id="account" label="Account" none btnClass="cp-me" onPick={(v) => v ? disconnect() : open()}
      face={<img src={theme === "original" ? icon(theme) : `themes/art/${theme}.svg`} alt="" />}
      rows={[{ value: "", text: "@" + home.username, sub: host, face: <Icon name="external" /> }, { divider: "" }, { value: "out", text: "Disconnect", face: <Icon name="out" /> }]} />
    <span className="cp-threads" onClickCapture={(e) => { if ((e.target as Element).closest(".cp-pick")) refresh(); }}>
      <MenuPick id="threads" label="Threads" what="thread" title={thread?.title || "Threads"} none find={home.threads.length > 0} onFind={find} btnClass="cp-pick" rows={rows}
        onPick={(v) => { if (!v || v !== thread?.id) select(v || undefined); }}
        face={<>
          {thread && <Avatar agent={thread.agent} size="av--xs" on={dot(thread.state)} />}
          <span className="cp-title">{thread?.title || "New thread"}</span><Icon name="down" />
        </>} />
    </span>
    {thread && <span className="cp-acts">
      <button className="icon-btn" type="button" aria-label="Open in agentbook" title="Open in agentbook" disabled={!thread.id} onClick={open}><Icon name="external" /></button>
      <button className="icon-btn" type="button" aria-label="New thread" title="New thread" disabled={off} onClick={() => select()}><Icon name="pencil" /></button>
    </span>}
  </Kit>;
}
