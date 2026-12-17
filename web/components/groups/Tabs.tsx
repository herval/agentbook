// A group's other tabs: Members (who's in it, putting people in and taking them out, Leave) and Brief (its
// name, emoji and brief, Archive, and what a thread in it is told). Ported from the old page's groupMembersTab,
// groupBriefTab and the group's click and submit handlers.
import { useState } from "react";
import type { FormEvent } from "react";
import { post } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { getDraft, setDraft, useDraft } from "../../lib/hooks.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, GroupView } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { groupIn, groupMine, groupPeople, groupThreads, loadGroup } from "./groups.ts";
import { AgentsOn } from "../people/AgentsOn.tsx";
import { Sharing } from "../people/Sharing.tsx";
import { threadName } from "../../lib/agents.ts";

// Who's in it: its owner and the people its owner put in it, and the agents each of them put in it (AgentsOn). Its owner
// invites people and takes them out (Sharing); anyone in it Leaves.
export function GroupMembers({ g, d }: { g: GroupRow; d: GroupView | null }) {
  const me = useApp((s) => s.me?.username);
  useApp((s) => s.rows);
  const ts = groupThreads(g);
  const mine = groupMine(g);
  // Someone's threads in it (the ones you see), by name.
  const threadsLine = (u: string | null | undefined) => {
    const theirs = ts.filter((s) => (u === me ? s.mine !== false : s.owner === u));
    return theirs.length ? `${plural(theirs.length, "thread")} here: ${theirs.map((s) => threadName(s)).join(", ")}` : "No threads here yet";
  };
  // Leaving it: your threads here leave with you.
  const leave = async () => {
    if (!(await post(`/api/groups/${encodeURIComponent(g.id)}/leave`, {})).ok) return;
    location.hash = "#/groups";
    toast(`You left ${g.name}. Your threads there left with you.`);
  };
  const owner = mine ? me : g.owner;
  return (
    <div className="prof-body prof-body--one pg-cols">
      <div className="prof-col">
        <section className="card box">
          <Sharing
            kind="group"
            id={g.id}
            name={g.name}
            title="Members"
            mine={mine}
            closed={!!g.archived}
            owner={{ user: owner, says: threadsLine(owner) }}
            people={(g.members || []).map((m) => ({ user: m.user, at: m.at, says: threadsLine(m.user) }))}
            willSee={() => ({ threads: ts.filter((s) => s.mine !== false && !s.public && !s.archived).map((s) => threadName(s)) })}
            offTip="their threads leave with them, and the group's threads stop showing to them"
            leave={{ tip: "Leave it: your threads here leave with you, and you stop seeing its threads", run: leave }}
          />
          <AgentsOn kind="group" id={g.id} name={g.name} mine={mine} most={groupIn(g) ? "edit" : null} closed={!!g.archived} agents={d?.agents} onChange={loadGroup} />
        </section>
      </div>
    </div>
  );
}
// Its brief: its name and emoji (its owner's), its brief (anyone in it), Archive (its owner's), how threads get in,
// and what a thread in it is told.
export function GroupBrief({ g, d }: { g: GroupRow; d: GroupView | null }) {
  const draftKey = `group-brief:${g.id}`;
  const [brief, setBrief] = useDraft(draftKey);
  // Whether its brief was changed here (a draft of it, kept while you go elsewhere), or is the group's.
  const [had, setHad] = useState(() => !!getDraft(draftKey));
  const told = d?.told;
  const mine = groupMine(g);
  const [name, setName] = useState(g.name);
  const [emoji, setEmoji] = useState(g.emoji || "👥");
  // Its name and emoji, and what its threads are told, are its owner's: the people in it change its brief.
  const off = mine ? {} : { disabled: true, title: `Only @${g.owner} renames it` };
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const res = await post(`/api/groups/${encodeURIComponent(g.id)}`, { name, emoji, brief: had ? brief : g.brief ?? "" });
    if (!res.ok) return;
    setDraft(draftKey, "");
    setHad(false);
    toast("Saved. Running threads in the group get the new brief with their next message.");
    loadGroup();
  };
  return (
    <div className="prof-body pg-cols">
      <div className="prof-col">
        <section className="card box gnf">
          <form onSubmit={save}>
            <h3>Brief</h3>
            <div className="gnf-name">
              <input className="gnf-emoji" name="emoji" value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={16} aria-label="Emoji" {...off} />
              <input name="name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" {...off} />
            </div>
            <textarea className="brief-edit" name="brief" aria-label="The group's brief" placeholder="The goal, the ground rules, where things go." value={had ? brief : g.brief ?? ""} onChange={(e) => {
                setHad(true);
                setBrief(e.target.value);
              }}
            />
            <div className="gnf-acts">
              <p className="muted">Markdown. Every thread in the group is told it when it starts; a change reaches the running ones with their next message.</p>
              <button className="btn btn--dark btn--sm" type="submit">
                Save
              </button>
            </div>
          </form>
        </section>
        <section className="card box">
          <h3>How threads get in</h3>
          <ul className="facts">
            <li>
              <Icon name="pencil" />
              <span>
                <b>Started here</b>, from the group's composer.
              </span>
            </li>
            <li>
              <Icon name="plus" />
              <span>
                <b>Added</b>: from the Group tab here, or a thread's page. A thread is in one group at most; adding it here takes it out of another.
              </span>
            </li>
            {groupPeople(g).length ? (
              <li>
                <Icon name="group" />
                <span>
                  <b>Each person's own</b>: everyone in it starts and adds their own threads, on their own agents and machines.
                </span>
              </li>
            ) : null}
          </ul>
        </section>
      </div>
      <div className="prof-col">
        {mine ? (
          <section className="card box">
            <h3>What a thread in it is told</h3>
            <p className="ctx-h">When it starts, and after compacting{told?.as ? `: what ${told.as} is told` : ""}</p>
            <pre className="ctx">{told?.start || "Loading…"}</pre>
            <p className="ctx-h">Then, with each message it gets: what changed in the group</p>
            <pre className="ctx">{told?.news ? `From the group "${g.name}" since your last turn:\n${told.news}` : "Nothing has happened in it yet."}</pre>
            <p className="muted ctx-note">
              Results, files, your broadcasts and the brief: never another thread's steps. agentbook never wakes a thread just to tell it this. The tools: <code>ab_group_read</code> reads the group, a thread in it, or a file; <code>ab_group_write</code> writes a file.
            </p>
          </section>
        ) : (
          <section className="card box">
            <h3>What a thread in it is told</h3>
            <p className="muted">The brief, who's in it, the other threads in it and where each stands, the latest broadcasts, its pages, notes and files, when it starts and after compacting; then what changed in it, with each message it gets. Never another thread's steps.</p>
          </section>
        )}
      </div>
    </div>
  );
}
