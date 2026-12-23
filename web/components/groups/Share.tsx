// Who's in a group, each with their role (people/Sharing.tsx): on its Members tab, and behind its Share button.
import { threadCalled } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { mayOn, isOwner } from "../../lib/may.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, Thread } from "../../lib/types.ts";
import { roleOf } from "../../../plugin/shared/roles.ts";
import { usePending } from "../people/AskedElsewhere.tsx";
import { Share } from "../people/Share.tsx";
import { Sharing } from "../people/Sharing.tsx";
import { groupMine, groupPeople, groupThreads, loadGroup, useGroupData } from "./groups.ts";

export function GroupSharing({ g, onClose }: { g: GroupRow; onClose?: () => void }) {
  const me = useApp((s) => s.me?.username);
  useApp((s) => s.rows);
  const d = useGroupData(g.id);
  const mine = groupMine(g);
  const names = (is: (s: Thread) => boolean) => groupThreads(g).filter(is).map(threadCalled);
  // Leaving it: your threads here leave with you.
  const leave = async () => {
    if (!(await post(`/api/groups/${encodeURIComponent(g.id)}/leave`, {})).ok) return;
    location.hash = "#/groups";
    toast(`You left ${g.name}. Your threads there left with you.`);
  };
  return (
    <Sharing
      kind="group"
      id={g.id}
      may={mayOn(g)}
      owner={mine ? me : g.owner}
      people={(g.members || []).flatMap((m) => (m.user ? [{ user: m.user, role: roleOf(m) }] : []))}
      agents={d?.agents}
      most={mine ? "own" : d?.agents_most || null}
      closed={!!g.archived}
      opens={() => ({ threads: names((s) => s.mine !== false && !s.archived) })}
      leaving={({ user, agent }) => names((s) => (agent ? s.agent === agent : s.mine === false && s.owner === user))}
      leave={() => void leave()}
      onChange={loadGroup}
      small={!!onClose}
      onClose={onClose}
    />
  );
}

export function GroupShare({ g }: { g: GroupRow }) {
  const me = useApp((s) => s.me?.username);
  const d = useGroupData(g.id);
  const pending = usePending("group", g.id);
  const people = [...(groupMine(g) ? [] : [g.owner || "?"]), ...groupPeople(g)].filter((u) => u !== me);
  return (
    <Share people={people} pending={pending.map((p) => p.user)} agents={(d?.agents || []).map((a) => a.id)} can={isOwner(g) && !g.archived}>
      {(close) => <GroupSharing g={g} onClose={close} />}
    </Share>
  );
}
