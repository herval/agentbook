// Over a thread's reply box, once a message of yours named contacts who can't see the thread: an offer to add them.
import { useState } from "react";
import { create } from "zustand";
import { getJSON } from "../../lib/api.ts";
import { listText } from "../../lib/format.ts";
import { contactsRe } from "../../lib/mentions.tsx";
import type { Thread } from "../../lib/types.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import { PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { RolePick } from "./RolePick.tsx";
import { rolesFor, share, whoIs } from "./Sharing.tsx";

// Contacts a message of yours named who can't see its thread, by the thread's id: a bar over its reply box offers to
// put them on it (ShareAsk), until you do, or say not now.
type Unseen = { user: string; display_name: string }[];
const useShareAsk = create<Record<string, Unseen>>(() => ({}));
// After a message of yours in thread `id`: the contacts its words name (@handle), and of those, the ones the server says
// can't see it (on it, or on a task, page, doc or in a group it's in, they can).
export async function askToShare(id: string, text: string) {
  const re = contactsRe();
  if (!re || !text) return;
  const named = [...new Set([...text.matchAll(re)].map((m) => m[2].toLowerCase()))];
  if (!named.length) return;
  const r = await getJSON<{ people: Unseen }>(`/api/threads/${encodeURIComponent(id)}/unseen?people=${encodeURIComponent(named.join(","))}`);
  const had = useShareAsk.getState()[id] || [];
  const all = [...had, ...(r?.people || []).filter((p) => !had.some((x) => x.user === p.user))];
  if (all.length) useShareAsk.setState({ [id]: all });
}
const dropAsk = (id: string, users?: string[]) =>
  useShareAsk.setState((st) => {
    const left = users ? (st[id] || []).filter((p) => !users.includes(p.user)) : [];
    const { [id]: _, ...rest } = st;
    return left.length ? { ...rest, [id]: left } : rest;
  }, true);

// Over a thread's reply box, once a message of yours named contacts who can't see it: who they are, the role they'd get
// (a Viewer's, unless you pick another), Add, which puts each on it, and Not now.
export function ShareAsk({ thread: s }: { thread: Pick<Thread, "id" | "mine" | "people"> }) {
  const ask = useShareAsk((st) => st[s.id]);
  const on = new Set((s.people || []).map((p) => p.user));
  // Someone put on it since (from its + menu, its side) isn't asked about any more.
  const left = (ask || []).filter((p) => !on.has(p.user));
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<Role>("view");
  if (s.mine === false || !left.length) return null;
  const who = listText(left.map((p) => `@${p.user}`));
  const add = async () => {
    setBusy(true);
    for (const p of left) if (!(await share({ kind: "thread", id: s.id }, p.user, role))) break;
    setBusy(false);
    dropAsk(s.id);
  };
  return (
    <div className="share-ask" role="status">
      <Icon name="lock" />
      <span className="faces">
        {left.slice(0, 3).map((p) => (
          <PersonAvatar key={p.user} who={p.user} size="av--xs" />
        ))}
      </span>
      <span className="share-ask-t">{who} can't see this thread.</span>
      <span className="share-ask-acts">
        <RolePick who={{ ...whoIs(left[0].user), name: who, call: who }} roles={rolesFor("thread", s.id)} most="comment" on={role} onGive={setRole} />
        <button type="button" disabled={busy} onClick={add}>
          Add
        </button>
        <button type="button" disabled={busy} onClick={() => dropAsk(s.id)}>
          Not now
        </button>
      </span>
    </div>
  );
}
