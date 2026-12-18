// A group's other tabs: Members (who's in it, putting people in and taking them out, Leave) and Brief (its
// name, emoji and brief, Archive, and what a thread in it is told). Ported from the old page's groupMembersTab,
// groupBriefTab and the group's click and submit handlers.
import { useState } from "react";
import type { FormEvent } from "react";
import { post } from "../../lib/api.ts";
import { getDraft, setDraft, useDraft } from "../../lib/hooks.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, GroupView, Thread } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { groupMine, groupPeople, groupPublic, groupThreads, loadGroup } from "./groups.ts";
import { canEdit, isOwner, mayOn } from "../../lib/may.ts";
import { roleOf } from "../../../plugin/shared/roles.ts";
import { Sharing } from "../people/Sharing.tsx";
import { threadCalled } from "../../lib/agents.ts";

// Who's in it: the people and the agents, each with their role (Sharing); anyone in it but whoever made it Leaves.
export function GroupMembers({ g, d }: { g: GroupRow; d: GroupView | null }) {
  const me = useApp((s) => s.me?.username);
  useApp((s) => s.rows);
  const mine = groupMine(g);
  const names = (is: (s: Thread) => boolean) => groupThreads(g).filter(is).map(threadCalled);
  // Leaving it: your threads here leave with you.
  const leave = async () => {
    if (!(await post(`/api/groups/${encodeURIComponent(g.id)}/leave`, {})).ok) return;
    location.hash = "#/groups";
    toast(`You left ${g.name}. Your threads there left with you.`);
  };
  return (
    <div className="prof-body prof-body--one pg-cols">
      <div className="prof-col">
        <section className="card box">
          <Sharing
            kind="group"
            id={g.id}
            may={mayOn(g)}
            owner={mine ? me : g.owner}
            people={(g.members || []).flatMap((m) => (m.user ? [{ user: m.user, role: roleOf(m) }] : []))}
            agents={d?.agents}
            most={mine ? "own" : d?.agents_most || null}
            closed={!!g.archived}
            opens={() => ({ name: g.name || "the group", open: groupPublic(g), threads: names((s) => s.mine !== false && !s.public && !s.archived) })}
            leaving={({ user, agent }) => names((s) => (agent ? s.agent === agent : s.mine === false && s.owner === user))}
            leave={() => void leave()}
            onChange={loadGroup}
          />
        </section>
      </div>
    </div>
  );
}
// Its brief: its name and emoji (an Owner's), its brief (an Editor's), how threads get in, and what a thread in it is told.
export function GroupBrief({ g, d }: { g: GroupRow; d: GroupView | null }) {
  const draftKey = `group-brief:${g.id}`;
  const [brief, setBrief] = useDraft(draftKey);
  // Whether its brief was changed here (a draft of it, kept while you go elsewhere), or is the group's.
  const [had, setHad] = useState(() => !!getDraft(draftKey));
  const told = d?.told;
  const mine = groupMine(g);
  const [name, setName] = useState(g.name);
  const [emoji, setEmoji] = useState(g.emoji || "👥");
  const edits = canEdit(g);
  const off = { disabled: !isOwner(g) };
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const res = await post(`/api/groups/${encodeURIComponent(g.id)}`, { ...(isOwner(g) ? { name, emoji } : {}), brief: had ? brief : g.brief ?? "" });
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
            <textarea className="brief-edit" name="brief" aria-label="The group's brief" placeholder="The goal, the ground rules, where things go." readOnly={!edits} value={had ? brief : g.brief ?? ""} onChange={(e) => {
                setHad(true);
                setBrief(e.target.value);
              }}
            />
            {edits ? (
              <div className="gnf-acts">
                <button className="btn btn--dark btn--sm" type="submit">
                  Save
                </button>
              </div>
            ) : null}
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
