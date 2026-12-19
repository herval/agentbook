// Share, in the composer's box: who the thread you're about to start is shared with. It starts as its agent's people.
import { ROLES_ON } from "../../../plugin/shared/roles.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import { Share, threadOpens } from "../people/Share.tsx";
import { Sharing } from "../people/Sharing.tsx";
import { useStartWith, YOU } from "./compose-state.ts";
import type { StartWith } from "./compose-state.ts";

// `at`: the agent's id, or YOU; `full`: it starts in Full access.
export function ComposeShare({ at, people, full, cls }: { at: string; people: StartWith; full: boolean; cls: string }) {
  const me = useApp((s) => s.me?.username);
  const you = at === YOU;
  const roles = ROLES_ON.thread.filter((r) => !(you && r === "edit") && !(full && (r === "edit" || r === "own")));
  return (
    <Share people={people.map((p) => p.user)} small float cls={cls}>
      {(close) => (
        <Sharing
          kind="thread"
          id=""
          may="manage"
          owner={me}
          people={people}
          roles={roles}
          pick={(user, role) => useStartWith.setState({ [at]: role ? (people.some((p) => p.user === user) ? people.map((p) => (p.user === user ? { user, role } : p)) : [...people, { user, role }]) : people.filter((p) => p.user !== user) })}
          opens={() => threadOpens({ agent: you ? null : at, machine: you ? undefined : agentOf(at).machine })}
          small
          onClose={close}
        />
      )}
    </Share>
  );
}
