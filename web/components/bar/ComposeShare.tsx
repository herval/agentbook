// Share, in the composer's box: who the thread you're about to start is shared with. It starts as its agent's people.
import { useApp } from "../../lib/store.ts";
import { Share } from "../people/Share.tsx";
import { Sharing } from "../people/Sharing.tsx";
import { useStartWith } from "./compose-state.ts";
import type { StartWith } from "./compose-state.ts";

// `at`: the agent's id, or YOU.
export function ComposeShare({ at, people, cls }: { at: string; people: StartWith; cls: string }) {
  const me = useApp((s) => s.me?.username);
  // Those you invited who haven't accepted: the thread is theirs once they do.
  const invited = useApp((s) => s.data?.invited);
  const waits = (user: string) => !!invited?.some((i) => i.user === user);
  return (
    <Share people={people.map((p) => p.user).filter((u) => !waits(u))} pending={people.map((p) => p.user).filter(waits)} small float cls={cls}>
      {(close) => (
        <Sharing
          kind="thread"
          id=""
          may="manage"
          owner={me}
          people={people}
          pick={(user, role) => useStartWith.setState({ [at]: role ? (people.some((p) => p.user === user) ? people.map((p) => (p.user === user ? { user, role } : p)) : [...people, { user, role }]) : people.filter((p) => p.user !== user) })}
          opens={() => ({})}
          small
          onClose={close}
        />
      )}
    </Share>
  );
}
