// What came of a pick on a feed post (FeedPostCard.tsx): what the thread that posted it is doing with it, by its live
// line, then where it stands and the line of its reply, a click from the thread. So a pick shows it was heard, and isn't
// only a tick on the card. None for a post with no thread of yours behind it (a key's, a bot's, someone else's), nor once
// that thread was told something else: what it does then isn't about the post. Once you wrote under the post, what came
// of the pick is there, over what you wrote (PostReplies.tsx), and so once another thread has the post or that thread's work.
import { exchangeOf, plainLine, saysOf } from "../../lib/chat.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { FPostRow, Thread } from "../../lib/types.ts";
import { StatusChip } from "../Chips.tsx";
import { goingNow, LiveLine, showsLive } from "../thread/Live.tsx";
import { behind } from "./PostReplies.tsx";

// Whether it was told something since that isn't the pick itself (server/api/feed-posts.ts words it) or a reply under
// the post.
const movedOn = (p: FPostRow, s: Thread): boolean =>
  !!p.picked && (s.last_messages || []).some((m) => m.from === "human" && !m.queued && !m.command && m.at > p.picked!.at && !m.text.startsWith(`Picked "${p.picked!.label}"`) && !p.said.some((r) => r.text === m.text));
function usePicker(p: FPostRow): Thread | null {
  const s = useApp((st) => (p.picked && !p.picked.moved && !p.said.some((r) => r.you && r.at > p.picked.at) ? behind(p, st) : null));
  return s && !movedOn(p, s) ? s : null;
}

export function AfterPick({ p }: { p: FPostRow }) {
  const s = usePicker(p);
  if (!s || !p.picked) return null;
  if (showsLive(s) && !goingNow(s)) return <LiveLine s={s} />;
  const { reply } = exchangeOf(s);
  const says = reply && reply.at > p.picked.at ? saysOf(reply) : null;
  const line = says && (says.line || plainLine(says.text));
  return (
    <a className="fp-went" href={threadHref(s.id)}>
      <StatusChip thread={s} />
      {line ? <span>{line}</span> : null}
    </a>
  );
}

// The same on a compact row, in a chip; or who has the last thing you wrote under the post, one that's at work first.
export function PickChip({ p }: { p: FPostRow }) {
  const s = usePicker(p) || (p.on?.find((g) => g.effective === "working") || p.on?.[0]) as unknown as Thread;
  return s ? <StatusChip thread={s} idle={false} /> : null;
}
