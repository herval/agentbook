// What an agent would otherwise write as prose, drawn on the reply that ends its turn (plugin/shared/shapes.ts): on its
// verdict, one card of what it decided on its own (each with the other ways) and what's next (whose); ab_move, the
// steps only you can do (yellow, as what needs you is); ab_shape, how something works (numbered steps with who does
// each), what happens in each case (the bad ones red), a whole in its parts (a bar), words that changed (old over new)
// and a recording with the moments to check (a tap plays from just before one).
// Their buttons send what they say, on the thread's latest reply only (`cx.act`); the card's lines are picked, for the
// reply's one Send bar (reply-choices.ts).
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { threadName } from "../../lib/agents.ts";
import { toast } from "../../lib/toast.ts";
import type { Cases, Clip, Flow, Move, OpenItem, Parts, ShapeAct, TurnCall, TurnShape, Wording } from "../../../plugin/shared/types.ts";
import { Icon } from "../Icon.tsx";
import { WChart } from "../pages/widgets.tsx";
import { Diagram } from "../visual/Diagram.tsx";
import { InlineMd } from "../worktrees/PageText.tsx";
import { peekOf } from "./Bubble.tsx";
import { AheadLine, GoBtn, priceText } from "./reply-made.tsx";
import type { ReplyCx } from "./reply-made.tsx";
import { callWays, openWays, repeats } from "./reply-choices.ts";
import { pickWay, toggleReplyPick, useReplyPicks } from "./reply-state.ts";

// A line of the agent's, its `code`, **bold** and links drawn.
export const Md = ({ cx, text }: { cx: ReplyCx; text: string }) => <InlineMd text={text} peek={peekOf(cx.s)} from={cx.s.id} />;

// A button that sends what it says, once; then a line that it went.
function Act({ cx, k, a }: { cx: ReplyCx; k: string; a: ShapeAct | null | undefined }) {
  if (!a || !cx.act) return null;
  if (cx.gone(k)) return <AheadLine what={`Told ${threadName(cx.s)}`} />;
  return <GoBtn cx={cx} k={k} label={a.label} says={a.says} dark={false} />;
}

// Something to type, with a button that copies it.
export function Copy({ v }: { v: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(v);
      toast("Copied.");
    } catch {
      toast("Select it and copy it by hand: the clipboard isn't open to this page.");
    }
  };
  return (
    <span className="sh-copy">
      <code>{v}</code>
      <button type="button" title="Copy" aria-label={`Copy ${v}`} onClick={copy}>
        <Icon name="copy" />
      </button>
    </span>
  );
}

const Head = ({ icon, title, n, children }: { icon?: "hand" | "path"; title: string; n?: ReactNode; children?: ReactNode }) => (
  <h4>
    {icon && <Icon name={icon} />}
    <span>{title}</span>
    {n != null && <small>{n}</small>}
    {children}
  </h4>
);

/* ---------- on its verdict ---------- */

// One line to pick: a circle where it's one of several ways, a box where it's on its own. Picking a circle that's
// already on lets it go (`off`), for a line that can have none.
function Pick({ group, on, pick, off, children }: { group?: string; on: boolean; pick: () => void; off?: () => void; children: ReactNode }) {
  return (
    <label className={`sh-pick${on ? " is-on" : ""}`}>
      {group ? <input type="radio" name={group} checked={on} onChange={pick} onClick={on ? off : undefined} /> : <input type="checkbox" checked={on} onChange={pick} />}
      <span>{children}</span>
    </label>
  );
}

// What it decided and what's next, one card: a line each. Something it decided has what it chose, picked, over the other
// ways it could go; what's next is ticked, or one of its ways picked, with its suggested replies (ab_suggest) after it;
// what's yours to do (outside agentbook) only says so. Picks go together, from the card's foot (`bar`). On an older
// reply, or someone else's, it's what it decided and what was left, with nothing to pick.
export function NextCard({ cx, calls, open, replies, bar }: { cx: ReplyCx; calls: TurnCall[]; open: OpenItem[]; replies: string[]; bar: ReactNode }) {
  const { m, act } = cx;
  const on = useReplyPicks(m.id);
  const id = useId();
  const told = <AheadLine what={`Told ${threadName(cx.s)}`} />;
  const next = act ? replies : [];
  return (
    <div className="sh sh-next">
      {calls.length > 0 && (
        <section>
          <Head title="What I decided" />
          <ul>
            {calls.map((c, i) => {
              const ways = act ? callWays(c) : [];
              const gone = cx.gone(`call:${i}`);
              const at = on.calls?.[i];
              if (!ways.length || gone)
                return (
                  <li key={i}>
                    <b>
                      <Md cx={cx} text={c.what} />
                    </b>{" "}
                    <Md cx={cx} text={c.chose} /> {gone && act && told}
                  </li>
                );
              return (
                <li key={i} role="radiogroup" aria-label={c.what}>
                  <b>
                    <Md cx={cx} text={c.what} />
                  </b>
                  <Pick group={`${id}c${i}`} on={at == null} pick={() => pickWay(m.id, "calls", i, null)}>
                    <Md cx={cx} text={c.chose} />
                  </Pick>
                  {ways.map((a, k) => (
                    <Pick group={`${id}c${i}`} on={at === k} pick={() => pickWay(m.id, "calls", i, k)} key={k}>
                      {a.label}
                    </Pick>
                  ))}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {(open.length > 0 || next.length > 0) && (
        <section>
          <Head title="What's next" />
          <ul>
            {open.map((o, i) => {
              const text = <Md cx={cx} text={o.text} />;
              const ways = act ? openWays(o) : [];
              const at = on.open?.[i];
              if (o.whose === "you")
                return (
                  <li className="sh-pick is-you" key={i}>
                    <Icon name="hand" />
                    <span>
                      <b>Yours</b> {text}
                    </span>
                  </li>
                );
              if (!ways.length || cx.gone(`open:${i}`))
                return (
                  <li className="sh-pick is-said" key={i}>
                    <span>
                      {text} {act && told}
                    </span>
                  </li>
                );
              if (ways.length === 1)
                return (
                  <li key={i}>
                    <Pick on={at === 0} pick={() => pickWay(m.id, "open", i, at === 0 ? null : 0)}>
                      {!repeats(ways[0].label, o.text) && <b>{ways[0].label}</b>} {text}
                    </Pick>
                  </li>
                );
              return (
                <li key={i} role="radiogroup" aria-label={o.text}>
                  <b>{text}</b>
                  {ways.map((a, k) => (
                    <Pick group={`${id}o${i}`} on={at === k} pick={() => pickWay(m.id, "open", i, k)} off={() => pickWay(m.id, "open", i, null)} key={k}>
                      {a.label}
                    </Pick>
                  ))}
                </li>
              );
            })}
            {next.map((r, i) =>
              cx.gone(`reply:${i}`) ? (
                <li className="sh-pick is-said" key={`r${i}`}>
                  <span>
                    {r} {told}
                  </span>
                </li>
              ) : (
                <li key={`r${i}`}>
                  <Pick on={!!on.replies?.[i]} pick={() => toggleReplyPick(m.id, i)}>
                    {r}
                  </Pick>
                </li>
              ),
            )}
          </ul>
        </section>
      )}
      {bar}
    </div>
  );
}

/* ---------- ab_move ---------- */

// The steps only you can do, where, each with what to copy or where to go; one button once you're done.
export function MoveBlock({ cx, mv }: { cx: ReplyCx; mv: Move }) {
  const done = cx.gone("move");
  return (
    <div className={`sh sh-move${done ? " is-done" : ""}`}>
      <Head icon="hand" title="Your move" n={mv.where ? <Md cx={cx} text={mv.where} /> : null} />
      <ol>
        {mv.steps.map((x, i) => (
          <li key={i}>
            <span>{x.link ? <a className="md-link" href={x.link} target="_blank" rel="noopener"><Md cx={cx} text={x.text} /></a> : <Md cx={cx} text={x.text} />}</span>
            {x.copy && <Copy v={x.copy} />}
          </li>
        ))}
      </ol>
      {(cx.act || mv.then) && (
        <div className="sh-move-f">
          {cx.act && (done ? <AheadLine what={`Told ${threadName(cx.s)}`} /> : <GoBtn cx={cx} k="move" label={mv.done.label} says={mv.done.says} />)}
          {mv.then && (
            <span className="muted">
              <Md cx={cx} text={mv.then} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- ab_shape ---------- */

// How something works: numbered steps down the page, who does each, the one that matters lit.
export function FlowBlock({ cx, f }: { cx: ReplyCx; f: Flow }) {
  return (
    <div className="sh sh-flow">
      {f.title && <Head title={f.title} />}
      <ol>
        {f.steps.map((x, i) => (
          <li className={x.state ? `is-${x.state}` : undefined} key={i}>
            {x.who && <span className="sh-who">{x.who}</span>}
            <span>
              <Md cx={cx} text={x.text} />
            </span>
            {x.note && <em>{x.note}</em>}
          </li>
        ))}
      </ol>
    </div>
  );
}

// What happens in each case, the good green and the bad red, and what to type to change it.
export function CasesBlock({ cx, c }: { cx: ReplyCx; c: Cases }) {
  return (
    <div className="sh sh-cases">
      {c.title && <Head title={c.title} />}
      <ul>
        {c.cases.map((x, i) => (
          <li className={x.tone ? `is-${x.tone}` : undefined} key={i}>
            <b>
              <Md cx={cx} text={x.when} />
            </b>
            <span>
              <Md cx={cx} text={x.then} />
            </span>
          </li>
        ))}
      </ul>
      {c.fixes?.length > 0 && (
        <p className="sh-cases-f">
          {c.fixes.map((x, i) => (
            <span key={i}>
              {x.label} <Copy v={x.copy} />
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

// One whole in its parts: a bar, its biggest part darkest, and each part sized under it.
export function PartsBlock({ cx, p }: { cx: ReplyCx; p: Parts }) {
  const total = p.parts.reduce((n, x) => n + x.value, 0);
  const tone = (i: number) => ({ background: `color-mix(in srgb, var(--hue, var(--ink-3)) ${Math.max(14, 78 - i * 24)}%, var(--card))` });
  const size = (n: number) => priceText(p.unit, Math.round(n * 100) / 100);
  return (
    <div className="sh sh-parts">
      <Head title={p.title} n={size(total)} />
      <div className="sh-bar" role="img" aria-label={p.parts.map((x) => `${x.label} ${size(x.value)}`).join(", ")}>
        {p.parts.map((x, i) => (x.value > 0 ? <span key={i} style={{ flexGrow: x.value, ...tone(i) }} title={`${x.label}: ${size(x.value)}`} /> : null))}
      </div>
      <ul>
        {p.parts.map((x, i) => (
          <li key={i}>
            <i style={tone(i)} />
            <b>
              <Md cx={cx} text={x.label} />
            </b>
            <span>
              {size(x.value)}
              {total > 0 && <small className="sh-pct">{Math.round((x.value / total) * 100)}%</small>}
            </span>
            {x.note && (
              <small>
                <Md cx={cx} text={x.note} />
              </small>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Words that changed: the old struck through over the new, why, and the way back.
export function WordingBlock({ cx, w }: { cx: ReplyCx; w: Wording }) {
  return (
    <div className="sh sh-words">
      {w.title && <Head title={w.title} />}
      {w.items.map((x, i) => (
        <div className={`sh-words-row${x.label ? "" : " no-label"}`} key={i}>
          {x.label && <small>{x.label}</small>}
          {x.from && <s>{x.from}</s>}
          <ins>{x.to}</ins>
        </div>
      ))}
      {w.why && (
        <p className="sh-why">
          <Md cx={cx} text={w.why} />
        </p>
      )}
      {w.back && cx.act && (
        <div className="sh-acts">
          <Act cx={cx} k="back" a={w.back} />
        </div>
      )}
    </div>
  );
}

const clock = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : `${s.toFixed(1)} s`);

// A recording with the moments to check: its track with a mark at each, and the marks listed; a tap plays from a
// couple of seconds before one. A video shows itself.
export function ClipBlock({ cx, c }: { cx: ReplyCx; c: Clip }) {
  const media = useRef<HTMLAudioElement & HTMLVideoElement>(null);
  const [len, setLen] = useState(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const span = len || Math.max(1, ...c.cues.map((x) => x.at + 5));
  const play = (t?: number) => {
    const el = media.current;
    if (!el) return;
    if (t != null) el.currentTime = Math.max(0, t - 2);
    else if (!el.paused) return el.pause();
    el.play().catch(() => toast("It didn't play: its file may not have reached the server yet."));
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (media.current) media.current.currentTime = ((e.clientX - r.left) / r.width) * span;
  };
  const props = {
    ref: media,
    src: c.file,
    preload: "metadata",
    onLoadedMetadata: () => Number.isFinite(media.current?.duration) && setLen(media.current.duration),
    onTimeUpdate: () => setAt(media.current?.currentTime || 0),
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
  } as const;
  return (
    <div className="sh sh-clip">
      {c.title && <Head title={c.title} />}
      {c.kind === "video" ? (
        <video className="sh-video" controls playsInline {...props} />
      ) : (
        <div className="sh-clip-top">
          <audio {...props} />
          <button className="sh-play" type="button" aria-label={playing ? "Pause" : "Play"} onClick={() => play()}>
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <div className="sh-track" onClick={seek} role="presentation">
            <i className="sh-track-at" style={{ width: `${Math.min(100, (at / span) * 100)}%` }} />
            {c.cues.map((x, i) => (
              <b className="sh-cue-m" style={{ left: `${Math.min(100, (x.at / span) * 100)}%` }} key={i} title={x.text}>
                <span>{i + 1}</span>
              </b>
            ))}
          </div>
          <small>{len ? clock(len) : ""}</small>
        </div>
      )}
      <ol>
        {c.cues.map((x, i) => (
          <li key={i}>
            <button type="button" title={`Play from ${clock(Math.max(0, x.at - 2))}`} onClick={() => play(x.at)}>
              <span className="n">{i + 1}</span>
              <Icon name="play" />
              {clock(x.at)}
            </button>
            <span>
              <Md cx={cx} text={x.text} />
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------- all of these, in order ---------- */

// What a reply's shape shows, in the order it's drawn on its thread's page (ReplyShape.tsx) and in the chat
// (views/feed/ChatShape.tsx), each in that place's own box. `title`: what goes over a part that doesn't draw its own.
export function shownParts(sh: TurnShape, cx: ReplyCx): { key: string; title?: ReactNode; node: ReactNode }[] {
  return [
    sh.flow && { key: "flow", node: <FlowBlock cx={cx} f={sh.flow} /> },
    sh.cases && { key: "cases", node: <CasesBlock cx={cx} c={sh.cases} /> },
    sh.parts && { key: "parts", node: <PartsBlock cx={cx} p={sh.parts} /> },
    sh.wording && { key: "wording", node: <WordingBlock cx={cx} w={sh.wording} /> },
    sh.clip && { key: "clip", node: <ClipBlock cx={cx} c={sh.clip} /> },
    sh.diagram && { key: "diagram", title: sh.diagram.title, node: <Diagram dg={sh.diagram} /> },
    sh.chart && { key: "chart", title: sh.chart.title, node: <WChart d={sh.chart} title={sh.chart.title} /> },
  ].filter(Boolean);
}
