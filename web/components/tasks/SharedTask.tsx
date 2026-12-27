// A task of someone on another agentbook that you're on (data.shared, lib/shared.ts), after your own in Tasks, on the
// board and in the feed's Tasks card: whose it is, and a tick box for its Editors. It stays on their agentbook, so its title
// opens their copy, a tick goes there, and it isn't dragged, sent to an agent or put anywhere from here.
import { useEffect, useState } from "react";
import type { SharedRow } from "../../../plugin/shared/api.ts";
import { atLeast } from "../../../plugin/shared/roles.ts";
import { post } from "../../lib/api.ts";
import { ago, agoText, firstLine } from "../../lib/format.ts";
import { theirThingHref } from "../../lib/route.ts";
import { sharedSays } from "../../lib/shared.ts";
import { toast } from "../../lib/toast.ts";
import { PersonAvatar } from "../Avatar.tsx";

const enc = encodeURIComponent;
const titleOf = (x: SharedRow) => x.title || "Untitled";
const hrefOf = (x: SharedRow) => theirThingHref(x.by, x.id);
const whenOf = (x: SharedRow) => (x.done && x.done_at) || x.at;

// Ticked here at once; `sent` until their agentbook says how it stands.
function SharedTick({ x }: { x: SharedRow }) {
  const [sent, setSent] = useState<boolean | null>(null);
  useEffect(() => setSent(null), [x.done]);
  const done = sent ?? !!x.done;
  const mark = done ? "✓" : "";
  if (!x.here || !atLeast(x.role, "edit"))
    return (
      <span className="tick-box is-fixed" aria-label={done ? "Done" : "Not done"}>
        {mark}
      </span>
    );
  const tick = async () => {
    setSent(!done);
    const r = await post(`/api/people/${enc(x.by)}/acts/task/${enc(x.id)}`, { do: "done", done: !done });
    if (r.ok) toast(`Sent to @${x.by}'s agentbook.`);
    else setSent(null);
  };
  return (
    <button className="tick-box" type="button" aria-label={done ? "Not done" : "Done"} onClick={() => void tick()}>
      {mark}
    </button>
  );
}
const Whose = ({ x }: { x: SharedRow }) => (
  <span className="chip chip--people" title={`@${x.by}'s, shared with you`}>
    <PersonAvatar who={x.by} size="av--xs" />
    <span>{x.by}'s</span>
  </span>
);
const When = ({ x, short = false }: { x: SharedRow; short?: boolean }) => (
  <time className="task-at" dateTime={whenOf(x)} title={`${x.done ? "Closed" : "Added"} ${new Date(whenOf(x)).toLocaleString()}`}>
    {short ? ago(whenOf(x)) : agoText(whenOf(x))}
  </time>
);

// On Tasks, in two lines, as TaskLine's.
export function SharedTaskLine({ x }: { x: SharedRow }) {
  const more = sharedSays(x) || (x.done ? "" : firstLine(x.start || ""));
  return (
    <li className={`task task--line${x.done ? " is-done" : ""}`} data-shared={x.id}>
      <SharedTick x={x} />
      <a className="task-text task-t" href={hrefOf(x)}>
        {titleOf(x)}
      </a>
      <When x={x} />
      <span className="task-sub">
        <Whose x={x} />
        {more ? (
          <>
            <i className="dot" aria-hidden="true" />
            <span>{more}</span>
          </>
        ) : null}
      </span>
    </li>
  );
}
// In the feed's Tasks card.
export function SharedTaskItem({ x }: { x: SharedRow }) {
  return (
    <li className={`task${x.done ? " is-done" : ""}`} data-shared={x.id}>
      <SharedTick x={x} />
      <span className="task-text">
        <a className="task-t" href={hrefOf(x)}>
          {titleOf(x)}
        </a>{" "}
        <Whose x={x} />
      </span>
    </li>
  );
}
// On the board.
// `feed`: on the Feed's, whose whole card is its link.
export function SharedTaskCard({ x, feed = false }: { x: SharedRow; feed?: boolean }) {
  const says = sharedSays(x);
  return (
    <article className={`bcard${feed ? " fcard" : ""}${x.done ? " is-done" : ""}`} data-shared={x.id}>
      <SharedTick x={x} />
      <a className="bcard-t task-t" href={hrefOf(x)} title={titleOf(x)}>
        {titleOf(x)}
      </a>
      <span className="bcard-meta">
        <Whose x={x} />
        {says ? <span>{says}</span> : null}
        <When x={x} short />
      </span>
    </article>
  );
}
