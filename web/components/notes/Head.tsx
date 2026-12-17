// A note's head and foot: where it is (Notes / the notes it's inside of / it), who's in it and when it was last
// changed, Share or who's on it, its markdown, its version, Archive and who sees it; the panel of who's on it; and at its
// foot, its words and who sees it, in words. Ported from the old page's renderNote, noteTools, noteSharePanel, noteWhoSees.
import { Fragment } from "react";
import { post } from "../../lib/api.ts";
import { agoText, plural } from "../../lib/format.ts";
import { artifactsHref, CAME_WORDS, cameFrom } from "../../lib/artifacts.ts";
import { agentHref, noteHref, personHref } from "../../lib/route.ts";
import { agentOf, getApp, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { agentName, threadLabelled, threadName } from "../../lib/agents.ts";
import { Avatar, PersonAvatar, ThingFace, YouAvatar } from "../Avatar.tsx";
import { FullBtn } from "../Full.tsx";
import { Icon } from "../Icon.tsx";
import { ArchiveBtn } from "../ArchiveBtn.tsx";
import { LEVEL_SHOWN, levelOf, NoteCorner } from "../Visibility.tsx";
import { when } from "../groups/groups.ts";
import { noteMdToggle } from "./editor.tsx";
import { loadNote, noteById, noteNames, noteOpen, setNote, useNote } from "./store.ts";
import type { NoteFull } from "./store.ts";
import { AgentsOn } from "../people/AgentsOn.tsx";
import { RoleWord, Sharing } from "../people/Sharing.tsx";

const atNames = (list: string[]) => list.map((u) => `@${u}`).join(", ");
const capFirst = (t: string) => String(t || "").replace(/^./, (c) => c.toUpperCase());

// Docs / the docs it's inside of (up to five) / it, by its title as you type it.
export function NoteCrumbs({ n }: { n: NoteFull }) {
  const title = useNote((s) => s.title);
  useApp((s) => s.data?.notes);
  const up = [];
  for (let p = noteById(n.parent), i = 0; p && i < 5; p = noteById(p.parent), i++) up.unshift(p);
  return (
    <p className="crumbs">
      <a href={artifactsHref("doc")}>Docs</a>
      {n.mine === false && (
        <>
          <span className="sep">/</span>
          <a href={personHref(n.owner_name)}>@{n.owner_name}'s</a>
        </>
      )}
      {up.map((p) => (
        <Fragment key={p.id}>
          <span className="sep">/</span>
          <a href={noteHref(p.id)}>
            <ThingFace kind="note" of={p} inline /> {p.title}
          </a>
        </Fragment>
      ))}
      <span className="sep">/</span>
      <span>{title || "Untitled"}</span>
    </p>
  );
}

// Who's in it (its owner and the people on it, then each agent that said something in it, breathing while its thread
// works), what you may do in it when that isn't everything, when it was last changed, Share (its owner's) or who's on it
// (shared with you), its markdown, its version, and who sees it, in its corner.
export function NoteTools({ n }: { n: NoteFull }) {
  const me = useApp((s) => s.me?.username);
  useApp((s) => s.rows);
  const { share, md, draft, look, versions } = useNote();
  const agents: string[] = [];
  for (const c of n.comments || []) for (const m of c.msgs) if (m.by?.agent && !agents.includes(m.by.agent)) agents.push(m.by.agent);
  const working = new Set(
    noteOpen(n, draft)
      .map((c) => (c.thread ? threadRow(c.thread) : null))
      .filter((s) => s && (s.effective === "working" || s.busy))
      .map((s) => s.agent),
  );
  const people = [n.mine === false ? n.owner_name : null, ...noteNames(n)].filter((u) => u && u !== me);
  const by = n.last?.by;
  const who = !by || by.user === me ? "" : by.user ? ` by @${by.user}` : ` by ${(by.post && threadLabelled(threadRow(by.post))) || agentOf(by.agent).name}`;
  const kept = n.versions?.length || n.version;
  const sharing = share === n.id;
  const mine = n.mine !== false;
  // On it yourself, here or through the doc it's in.
  const on = (n.people || []).some((p) => p.user === me);
  const came = cameFrom(n.from);
  return (
    <div className="nh-tools">
      <span className="avs">
        {mine && <YouAvatar size="av--xs" />}
        {people.slice(0, 4).map((u) => (
          <a key={`u:${u}`} href={personHref(u)} title={`@${u}${u === n.owner_name && n.mine === false ? ", its owner" : ", on it"}`}>
            <PersonAvatar who={u} size="av--xs" />
          </a>
        ))}
        {agents.slice(0, 5).map((a) => (
          <a key={`a:${a}`} href={agentHref(a)} className={working.has(a) ? "is-live" : ""} title={`${agentName(a)}${working.has(a) ? ", working on it now" : ""}`}>
            <Avatar agent={a} size="av--xs" />
          </a>
        ))}
      </span>
      <RoleWord of={n} />
      <span className="nh-when" title={`Edited ${when(n.updated)}${who}`}>
        Edited {agoText(n.updated)}
        {who}
      </span>
      {came ? (
        <a className="nh-from" href={n.from} target="_blank" rel="noopener noreferrer" title={`A copy of this ${came === "chatgpt" ? "ChatGPT page" : "claude.ai doc"}, kept here`}>
          {CAME_WORDS[came]}
        </a>
      ) : null}
      <span className="sp"></span>
      {mine ? (
        <button className={`btn btn--sm${sharing ? " is-on" : ""}`} type="button" aria-expanded={sharing} title="Put people on it" onClick={() => setNote({ share: sharing ? null : n.id })}>
          <Icon name="group" />
          <span>Share</span>
        </button>
      ) : on ? (
        <button className={`btn btn--sm${sharing ? " is-on" : ""}`} type="button" aria-expanded={sharing} title="Who's on it, and what each can do; or leave it" onClick={() => setNote({ share: sharing ? null : n.id })}>
          <Icon name="group" />
          <span>People</span>
        </button>
      ) : null}
      {n.can_edit !== false ? (
        <button className={`btn btn--sm nh-aa${look ? " is-on" : ""}`} type="button" aria-expanded={look} aria-label="How it looks" title="Font and page width" onClick={() => setNote({ look: !look })}>
          Aa
        </button>
      ) : null}
      <button className={`btn btn--sm${md ? " is-on" : ""}`} type="button" title="The markdown it's kept as" onClick={noteMdToggle}>
        <Icon name="code" />
        <span>Markdown</span>
      </button>
      {n.can_edit !== false ? (
        <button className={`btn btn--sm${versions !== null ? " is-on" : ""}`} type="button" aria-expanded={versions !== null} title="Versions: read one, or put it back" onClick={() => setNote({ versions: versions === null ? "" : null })}>
          <Icon name="history" />
          <span>v{n.version}</span>
        </button>
      ) : (
        <span className="btn btn--sm is-quiet" title={`${plural(kept, "version")} kept${n.last?.accepted ? ", the latest an accepted suggestion" : ""}`}>
          <Icon name="history" />
          <span>v{n.version}</span>
        </span>
      )}
      <FullBtn words={false} />
      {mine && <ArchiveBtn kind="note" id={n.id} archived={!!n.archived} tip="under Archived in Artifacts, and the people on it still see it" className="btn btn--sm" />}
      <NoteCorner n={n} />
    </div>
  );
}

export function NoteWhoSees({ n }: { n: NoteFull }) {
  const me = useApp((s) => s.me?.username);
  const lv = levelOf(n.visibility);
  const icon = <Icon name={LEVEL_SHOWN[lv][0]} />;
  if (n.mine === false) {
    const on = n.role || n.can_edit || lv !== "public" ? "shared with you" : "public";
    return (
      <>
        {icon}@{n.owner_name}'s, {on}
      </>
    );
  }
  const names = noteNames(n).filter((u) => u !== me);
  const people = names.length ? `you and ${atNames(names)}` : "only you";
  return (
    <>
      {icon}
      {lv === "public" ? `${capFirst(people)} and your contacts` : capFirst(people)}
    </>
  );
}

// Under its head: who's on it and what each may do, and for its owner, inviting people (Sharing). They see it and the
// docs inside it; who can edit it works in it as its owner does, and sees the threads its comments talk to. One on it
// through a doc it's inside of comes off there.
export function NoteSharePanel({ n }: { n: NoteFull }) {
  const me = useApp((s) => s.me?.username);
  // What someone new on it would see: the docs inside it, however deep, and your private threads their comments and
  // its own talk to.
  const willSee = () => {
    const all = getApp().data?.notes || [];
    const inside = all.filter((x) => {
      for (let p = noteById(x.parent), i = 0; p && i < 100; p = noteById(p.parent), i++) if (p.id === n.id) return true;
      return x.parent === n.id;
    });
    const ids = new Set([...(n.comments || []).map((c) => c.thread), ...inside.flatMap((x) => x.threads || [])]);
    const threads = [...ids].map((id) => (id ? threadRow(id) : null)).filter((s) => s && s.mine !== false && !s.public);
    return { threads: threads.map((s) => threadName(s)), notes: inside.map((x) => x.title || "Untitled") };
  };
  // Taking yourself off one shared with you: it stops showing to you. Not here when you're on it through the doc it's in.
  const leave = () =>
    post(`/api/notes/${encodeURIComponent(n.id)}/leave`, {}).then((r) => {
      if (!r.ok) return;
      toast(`You're off "${n.title || "Untitled"}".`);
      location.hash = artifactsHref("doc");
    });
  return (
    <div className="tk-share nt-share">
      <Sharing
        kind="note"
        id={n.id}
        name={`"${n.title || "Untitled"}"`}
        title="People"
        mine={n.mine !== false}
        leave={(n.people || []).some((p) => p.user === me && !p.from) ? { tip: "Take yourself off it: it stops showing to you", run: () => void leave() } : undefined}
        owner={{ user: n.mine === false ? n.owner_name : me }}
        people={(n.people || []).map((p) => {
          const may = { role: p.role, least: p.least };
          if (!p.from) return { user: p.user, at: p.at, ...may };
          const from = noteById(p.from);
          return {
            user: p.user,
            fixed: true,
            ...may,
            says: (
              <>
                Through{" "}
                {from ? (
                  <a href={noteHref(p.from)}>
                    <ThingFace kind="note" of={from} inline /> {from.title}
                  </a>
                ) : (
                  "the doc it's in"
                )}
              </>
            ),
          };
        })}
        willSee={willSee}
        offTip="it stops showing to them"
        onChange={loadNote}
        small
      />
      <AgentsOn kind="note" id={n.id} name={`"${n.title || "Untitled"}"`} mine={n.mine !== false} most={n.mine !== false ? "edit" : n.agents_most || null} agents={n.agents} onChange={loadNote} small />
    </div>
  );
}
