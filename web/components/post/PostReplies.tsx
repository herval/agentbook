// What was said under a feed post, and the box to say something there. Under a post from a thread of yours it's that
// thread's own box (ReplyBox): who it goes to and what they run on, files, and @ for anyone else. What's sent there goes
// where the box sends it, and shows here too. Under any other post (a key's, a bot's, someone else's in a group) it's the
// same box for words alone, which go to whoever posted. A poll takes votes, and has no box.
import { post } from "../../lib/api.ts";
import { ago, hueVars } from "../../lib/format.ts";
import { marksQuote } from "../../lib/said.ts";
import { useApp } from "../../lib/store.ts";
import type { AppState } from "../../lib/store.ts";
import type { FPostRow, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { WordsBox } from "../WordsBox.tsx";
import { SaidText } from "../thread/Bubble.tsx";
import { Cover, FileChip, isPicFile } from "../thread/FileChip.tsx";
import { MarksQuoteView } from "../thread/Quotes.tsx";
import { ReplyBox } from "../thread/ReplyBox.tsx";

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
  return (
    <div className={`cmt${r.poster ? " cmt-agent" : ""}${pics.length ? " cmt-pics" : ""}`} style={r.poster && p.poster.agent ? hueVars(p.poster.agent) : undefined}>
      {r.you ? (
        <YouAvatar />
      ) : !r.poster ? (
        <PersonAvatar who={r.user} />
      ) : p.poster.agent ? (
        <Avatar agent={p.poster.agent} size="av--sm" />
      ) : (
        <span className="av av--sm fp-src">
          <Icon name="plug" />
        </span>
      )}
      <div className="cmt-wide">
        <div className="cmt-bub">
          <b>{r.poster ? p.poster.name : r.who}</b>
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
          <span>{ago(r.at)}</span>
        </div>
      </div>
    </div>
  );
}

// The box under a post with no thread of yours behind it.
const PosterBox = ({ p }: { p: FPostRow }) => (
  <WordsBox data-fpost={p.id} draft={`fp:${p.id}`} placeholder={`Reply to ${p.poster.name}…`} label="Reply" send={(text) => post(`/api/posts/${encodeURIComponent(p.id)}/reply`, { text })} />
);

export function PostReplies({ p }: { p: FPostRow }) {
  const s = useApp((st) => behind(p, st));
  if (!p.replies && !p.said.length) return null;
  return (
    <div className="fp-said comments">
      {p.said.map((r) => (
        <Said key={r.id} p={p} r={r} s={s} />
      ))}
      {!p.replies ? null : s ? <ReplyBox s={s} name={p.poster.name} under={p.id} /> : <PosterBox p={p} />}
    </div>
  );
}
