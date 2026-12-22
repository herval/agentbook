// The top of the panel: the account behind the mascot, and which thread is in the panel. The name opens every thread
// Chrome can use, the ones that need the person first; picking one brings it in, on the page in front.
import { useContext } from "react";
import type { BrowserHome } from "../plugin/shared/browser.ts";
import { threadName } from "../web/lib/agents.ts";
import { ago } from "../web/lib/format.ts";
import { plainMentions } from "../web/lib/mentions.tsx";
import { Avatar } from "../web/components/Avatar.tsx";
import { MenuPick } from "../web/components/MenuPick.tsx";
import type { MenuRow } from "../web/components/MenuPick.tsx";
import { Icon } from "../web/components/Icon.tsx";
import { Kit } from "./kit.tsx";
import { Edition, icon } from "./theme.ts";

type Thread = BrowserHome["threads"][number];
const sections: { label: string; state: Thread["state"] }[] = [
  { label: "Needs you", state: "needs" }, { label: "Working", state: "working" }, { label: "Earlier", state: undefined },
];
const dot = (state: Thread["state"]) => state === "working" ? "active" : state === "needs" && state;

export function Top({ home, host, thread, off, select, open, disconnect, refresh }: {
  home: BrowserHome; host: string; thread?: Pick<Thread, "id" | "title" | "agent" | "state">; off: boolean;
  select: (id?: string) => void; open: () => void; disconnect: () => void; refresh: () => void;
}) {
  const theme = useContext(Edition);
  const rows: MenuRow[] = [{ value: "", text: "New thread", face: <Icon name="plus" />, off }];
  for (const { label, state } of sections) {
    const list = home.threads.filter((t) => (t.state === "done" ? undefined : t.state) === state);
    if (list.length) rows.push({ divider: label }, ...list.map((t): MenuRow => {
      const title = plainMentions(t.title), sub = [threadName(t), t.where].filter(Boolean).join(" · ");
      return { value: t.id, text: title, find: title + " " + sub, sub, note: ago(t.updated), face: <Avatar agent={t.agent} size="av--sm" on={dot(t.state)} />, on: t.id === thread?.id, off };
    }));
  }
  return <Kit as="header" className="cp-top">
    <MenuPick id="account" label="Account" none btnClass="cp-me" onPick={(v) => v ? disconnect() : open()}
      face={<img src={theme === "original" ? icon(theme) : `themes/art/${theme}.svg`} alt="" />}
      rows={[{ value: "", text: "@" + home.username, sub: host, face: <Icon name="external" /> }, { divider: "" }, { value: "out", text: "Disconnect", face: <Icon name="out" /> }]} />
    <span className="cp-threads" onClickCapture={(e) => { if ((e.target as Element).closest(".cp-pick")) refresh(); }}>
      <MenuPick id="threads" label="Threads" what="thread" title={thread?.title || "Threads"} none find={home.threads.length > 0} btnClass="cp-pick" rows={rows}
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
