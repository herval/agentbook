// What was said under a feed post, and the box to say something there. Under a post from a thread of yours it's that
// thread's own box (ReplyBox): who it goes to and what they run on, files, and @ for anyone else. What's sent there goes
// where the box sends it, and shows here too, with what comes of it, as a thread's card shows its conversation: who's on
// it, what they ask or what stops them, and what they say back (server/api/post-answers.ts). Under any other post (a
// key's, a bot's, someone else's in a group) it's the same box for words alone, which go to whoever posted. A poll takes
// votes, and has no box.
import { Fragment } from "react";
import { threadName } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { clock, hueVars } from "../../lib/format.ts";
import { threadHref } from "../../lib/route.ts";
import { marksQuote } from "../../lib/said.ts";
import { threadRow, useApp } from "../../lib/store.ts";
import type { AppState } from "../../lib/store.ts";
import type { FPostRow, PostOn, Thread } from "../../lib/types.ts";
import { elsewhere } from "../../../plugin/shared/fallbacks.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { StatusChip } from "../Chips.tsx";
import { CONVO_PX, Fold } from "../Fold.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { WordsBox } from "../WordsBox.tsx";
import { Bubble, SaidText, Undelivered } from "../thread/Bubble.tsx";
import { Cover, FileChip, isPicFile } from "../thread/FileChip.tsx";
import { GuestNow, guestLive } from "../thread/Guests.tsx";
import { goingNow, LiveLine, showsLive } from "../thread/Live.tsx";
import { foldPics, knownFiles } from "../thread/msg-pics.ts";
import { MarksQuoteView } from "../thread/Quotes.tsx";
import { ReplyBox } from "../thread/ReplyBox.tsx";
import { AskBlock, InConvo, WaitingElsewhere, waitsElsewhere } from "./Ask.tsx";
import { FallbackLine, showsFallback } from "./Fallback.tsx";

// The thread behind it, whole: the server sends it with the post, on the feed (q/feed) and on the post's own page.
export function behind(p: FPostRow, st: AppState): Thread | null {
  const id = p.mine && p.replies ? p.poster.thread : null;
  return !id ? null : st.behind?.id === id ? st.behind : (st.feed?.records[`thread:${id}`] as Thread) || null;
}

const NO_THREAD = { id: "" } as Thread;

// Something said under it, as a thread draws a message: who said it, their words, and what they sent with them.
function Said({ p, r, s }: { p: FPostRow; r: FPostRow["said"][number]; s: Thread | null }) {
  const files = r.files.filter((f) => !f.away).map((f) => ({ ...f, title: f.name, from: r.you ? "human" : "", post: p.poster.thread }));
  const away = r.files.filter((f) => f.away);
  const pics = files.filter(isPicFile);
  const chips = files.filter((f) => !isPicFile(f));
  const marks = pics.length ? marksQuote(r.text) : null;
  // Its machine is off, and gets it once it's back.
  const waits = r.you && s?.offline && s.waiting?.some((w) => w.text === r.text);
  // One of the poster's: another agent's, when that one had the post then.
  const agent = r.agent || p.poster.agent;
  return (
    <div className={`cmt${r.poster ? " cmt-agent" : ""}${pics.length ? " cmt-pics" : ""}${r.failed ? " is-failed" : ""}`} style={r.poster && agent ? hueVars(agent) : undefined}>
      {r.you ? (
        <YouAvatar />
      ) : !r.poster ? (
        <PersonAvatar who={r.user} />
      ) : agent ? (
        <Avatar agent={agent} size="av--sm" />
      ) : (
        <span className="av av--sm fp-src">
          <Icon name="plug" />
        </span>
      )}
      <div className="cmt-wide">
        <div className="cmt-bub">
          <b>{r.poster && !r.agent ? p.poster.name : r.who}</b>
          {r.poster ? <Markdown text={r.text} from={s?.id} /> : marks ? <MarksQuoteView q={marks} s={s || NO_THREAD} /> : <SaidText text={r.text} s={s || NO_THREAD} />}
          {pics.length > 0 && <Cover pics={pics} count={pics.length} msg />}
          {chips.length + away.length > 0 && (
            <div className="msg-files">
              {chips.map((f) => (
                <FileChip key={f.id} f={f} />
              ))}
              {away.map((f) => (
                <span key={f.id} className="chip">
                  <Icon name="clip" />
                  {f.name}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="cmt-meta">
          <time>{clock(r.at)}</time>
          {waits ? <span>Waits for {s.machine}</span> : r.queued ? <span>Queued</span> : null}
          {r.failed ? <Undelivered m={{ id: r.failed.id, failed: r.failed }} s={{ id: r.failed.thread, agent: r.failed.agent }} /> : null}
        </div>
      </div>
    </div>
  );
}

// The box under a post with no thread of yours behind it.
const PosterBox = ({ p }: { p: FPostRow }) => (
  <WordsBox data-fpost={p.id} draft={`fp:${p.id}`} placeholder={`Reply to ${p.poster.name}…`} label="Reply" send={(text) => post(`/api/posts/${encodeURIComponent(p.id)}/reply`, { text })} />
);

// Who has the last thing you said there, as a thread's card says it of its own: at work, by the live line; what they ask
// you; what stopped them; and one that has said nothing back and isn't at work, how it stands.
function OnIt({ g, s }: { g: PostOn; s: Thread }) {
  const all = useApp((st) => st.data?.questions);
  const qs = (all || []).filter((q) => q.post === g.id && !q.answered);
  const own = g.id === s.id;
  // (How that one stands itself: its card's record says Needs you or Running for a subthread of its too.)
  const t = own ? { ...s, effective: g.effective } : (g as unknown as Thread);
  const stopped = own && !qs.length && waitsElsewhere(t);
  const live = own ? showsLive(t) && !goingNow(t) : guestLive(t);
  return (
    <>
      {qs.map((q) => (
        <InConvo key={q.id} thread={t}>
          <AskBlock q={q} />
        </InConvo>
      ))}
      {live ? own ? <LiveLine s={t} /> : <GuestNow g={t} /> : null}
      {stopped ? (
        <InConvo thread={t}>
          <WaitingElsewhere thread={t} />
        </InConvo>
      ) : null}
      {!qs.length && !live && !stopped && !g.answered ? (
        <a className="fp-went" href={threadHref(g.id)}>
          <StatusChip thread={t} />
          <span>{threadName(t)}</span>
        </a>
      ) : null}
    </>
  );
}

export function PostReplies({ p }: { p: FPostRow }) {
  const s = useApp((st) => behind(p, st));
  const alone = useApp((st) => st.route.name === "fpost");
  if (!p.replies && !p.said.length) return null;
  // The thread as a bubble of what it said back reads it: with the files in those, and the other threads that wrote one.
  const others = [...new Set((p.answers || []).map((m) => m.guest).filter((id) => id && !s?.guests?.some((g) => g.id === id)))].map((id) => threadRow(id)).filter(Boolean);
  const from = s && ({ ...s, last_files: [...(p.answer_files || []), ...(s.last_files || [])], guests: [...(s.guests || []), ...others] } as Thread);
  const answers = from ? foldPics(p.answers || [], knownFiles(from)) as NonNullable<FPostRow["answers"]> : [];
  const after = (id: string | null) => answers.filter((m) => m.after === id).map((m) => <Bubble key={m.id} m={m} s={from} card={!alone} under={p.id} />);
  // The one that took the thread over has what you said last: who it is, and why, over what it says.
  const last = p.said.findLast((r) => r.you)?.id;
  const over = s && elsewhere(s.fallback) ? s.fallback.post || s.fallback.lid : null;
  const taken = !!over && showsFallback(s) && (p.on?.some((g) => g.id === over) || answers.some((m) => m.after === last && m.guest === over));
  const lines = [
    ...after(null),
    ...p.said.flatMap((r) => [<Said key={r.id} p={p} r={r} s={s} />, taken && r.id === last ? <FallbackLine key="over" s={s} /> : null, ...after(r.id)]).filter(Boolean),
  ];
  return (
    <div className="fp-said comments">
      {alone || !answers.length ? (
        lines
      ) : (
        <Fold id={`fp:${p.id}`} end max={CONVO_PX}>
          {lines.map((l) => (
            <Fragment key={l.key}>{l}</Fragment>
          ))}
        </Fold>
      )}
      {s ? p.on?.map((g) => <OnIt key={g.id} g={g} s={s} />) : null}
      {!p.replies ? null : s ? <ReplyBox s={s} name={p.poster.name} under={p.id} /> : <PosterBox p={p} />}
    </div>
  );
}
