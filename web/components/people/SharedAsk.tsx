// A page, a doc, a group or a task someone on another agentbook shared with you (server/api/people-spaces.ts), before you've
// answered: Accept says yes and goes there, Decline says no. On top of Artifacts, Groups or Tasks, a row each; at its own
// address, where a link to one goes, the whole screen, and once you've said yes, what's awaited until their agentbook sends
// a copy.
import { useState } from "react";
import type { SharedRow } from "../../../plugin/shared/api.ts";
import { ROLE_WORDS } from "../../../plugin/shared/roles.ts";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { go, theirThingHref } from "../../lib/route.ts";
import { SHARED_SCREEN } from "../../lib/shared.ts";
import { setApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { PersonAvatar } from "../Avatar.tsx";

const enc = encodeURIComponent;
const A: Record<SharedRow["kind"], string> = { page: "A page", note: "A doc", group: "A group", task: "A task" };
export const sharedTitle = (x: SharedRow) => x.title || A[x.kind];

// Said here at once, and by the page's own data once the server's comes.
async function answer(x: SharedRow, yes: boolean): Promise<boolean> {
  const r = await post(`/api/people/${enc(x.by)}/spaces/${x.kind}/${enc(x.id)}`, { yes });
  if (!r.ok) return false;
  const same = (y: SharedRow) => y.by === x.by && y.kind === x.kind && y.id === x.id;
  setApp((s) => (s.data?.shared ? { data: { ...s.data, shared: yes ? s.data.shared.map((y) => (same(y) ? { ...y, state: "in" as const } : y)) : s.data.shared.filter((y) => !same(y)) } } : {}));
  return true;
}

function Acts({ x, declined }: { x: SharedRow; declined?: () => void }) {
  const [busy, setBusy] = useState(false);
  const say = async (yes: boolean) => {
    setBusy(true);
    const went = await answer(x, yes);
    setBusy(false);
    if (!went) return;
    if (yes) return go(theirThingHref(x.by, x.id));
    toast(`Declined "${sharedTitle(x)}".`);
    declined?.();
  };
  return (
    <span className="shared-acts">
      <button className="btn btn--sm btn--dark" type="button" disabled={busy} data-accept={x.id} onClick={() => void say(true)}>
        Accept
      </button>
      <button className="btn btn--sm btn--line" type="button" disabled={busy} onClick={() => void say(false)}>
        Decline
      </button>
    </span>
  );
}

// How many are new, beside the way to them (the sidebar, the feed's Tasks card).
export const NewCount = ({ n }: { n: number }) =>
  n ? (
    <span className="nav-unread-pill nav-unread-pill--blue" title={`${n} new from contacts`}>
      {n}
    </span>
  ) : null;

export function SharedAsks({ list }: { list: SharedRow[] }) {
  if (!list.length) return null;
  return (
    <section className="card box shared-asks" aria-label="New from contacts">
      <h3>New from contacts</h3>
      {list.map((x) => (
        <div className="ctb" key={`${x.by}/${x.kind}:${x.id}`} data-asked={x.id}>
          <PersonAvatar who={x.by} size="av--sm" />
          <div>
            <b>{sharedTitle(x)}</b>
            <p className="muted">
              @{x.by} · {ROLE_WORDS[x.role]} · {agoText(x.at)}
            </p>
          </div>
          <Acts x={x} />
        </div>
      ))}
    </section>
  );
}

// At its own address, while there's nothing of it to show.
export function SharedWait({ x }: { x: SharedRow }) {
  return (
    <section className="card box shared-wait" data-state={x.state}>
      <PersonAvatar who={x.by} />
      <h2>{sharedTitle(x)}</h2>
      {x.state === "asked" ? (
        <>
          <p className="muted">
            From @{x.by} · {ROLE_WORDS[x.role]}
          </p>
          <Acts x={x} declined={() => go(`#/${SHARED_SCREEN[x.kind]}`)} />
        </>
      ) : (
        <p className="muted" role="status">
          {x.off ? `@${x.by}'s agentbook is offline, last online ${agoText(x.off)}. Opens here once back online.` : `Loading from @${x.by}'s agentbook…`}
        </p>
      )}
    </section>
  );
}
