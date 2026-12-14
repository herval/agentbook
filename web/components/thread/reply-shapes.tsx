// What an agent would otherwise write as prose, drawn on the reply that ends its turn (plugin/shared/shapes.ts): on its
// verdict, how far the work got (a line of stops), the calls it made on its own (each with the other way) and what's
// still open (whose); ab_move, the steps only you can do (yellow, as what needs you is); ab_shape, how something works
// (numbered steps with who does each), what happens in each case (the bad ones red), a whole in its parts (a bar),
// words that changed (old over new) and a recording with the moments to check (a tap plays from just before one).
// Their buttons send what they say, on the thread's latest reply only (`cx.act`); a call's and an open item's only
// pick it when the reply has more than one decision (`cx.batch`), for its one Send bar.
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "../../lib/toast.ts";
import type { Cases, Clip, Flow, Move, OpenItem, Parts, ShapeAct, TurnCall, Wording } from "../../../plugin/shared/types.ts";
import { Icon } from "../Icon.tsx";
import { InlineMd } from "../worktrees/PageText.tsx";
import { peekOf } from "./Bubble.tsx";
import { AheadLine, GoBtn, priceText } from "./reply-made.tsx";
import type { ReplyCx } from "./reply-made.tsx";
import { toggleWorkPick, useReplyPicks } from "./reply-state.ts";

// A line of the agent's, its `code`, **bold** and links drawn.
const Md = ({ cx, text }: { cx: ReplyCx; text: string }) => <InlineMd text={text} peek={peekOf(cx.s)} from={cx.s.id} />;

// A button that sends what it says, once; then a line that it went. With other decisions on the reply (`cx.batch`) and
// a `pick` (a call's, an open item's), it only picks it, for the reply's Send bar.
function Act({ cx, k, a, dark = false, pick }: { cx: ReplyCx; k: string; a: ShapeAct | null | undefined; dark?: boolean; pick?: { on: boolean; flip: () => void } }) {
  if (!a || !cx.act) return null;
  if (cx.gone(k)) return <AheadLine what={`Told ${cx.s.label || "it"}`} />;
  if (cx.batch && pick)
    return (
      <button className={`btn ${pick.on ? "btn--dark" : "btn--line"} btn--sm`} type="button" aria-pressed={pick.on} onClick={pick.flip}>
        {pick.on && <Icon name="check" />}
        {a.label}
      </button>
    );
  return <GoBtn cx={cx} k={k} label={a.label} says={a.says} dark={dark} />;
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

// The calls it made on its own, each with the other way a click away.
export function CallsBlock({ cx, calls }: { cx: ReplyCx; calls: TurnCall[] }) {
  const on = useReplyPicks(cx.m.id).calls || {};
  return (
    <div className="sh sh-calls">
      <Head title="Calls I made" n={calls.length > 1 ? calls.length : null} />
      <ul>
        {calls.map((c, i) => (
          <li key={i}>
            <span>
              <b>
                <Md cx={cx} text={c.what} />
              </b>{" "}
              <Md cx={cx} text={c.chose} />
            </span>
            <Act cx={cx} k={`call:${i}`} a={c.other} pick={{ on: !!on[i], flip: () => toggleWorkPick(cx.m.id, "calls", i) }} />
          </li>
        ))}
      </ul>
    </div>
  );
}

// What's still open, and whose: yours (out of agentbook, no button), or its agent's once you say.
export function OpenBlock({ cx, open }: { cx: ReplyCx; open: OpenItem[] }) {
  const on = useReplyPicks(cx.m.id).open || {};
  return (
    <div className="sh sh-open">
      <Head title="Still open" n={open.length > 1 ? open.length : null} />
      <ul>
        {open.map((o, i) => (
          <li key={i}>
            <span className={`sh-own${o.whose === "you" ? " is-you" : ""}`}>{o.whose === "you" ? "Yours" : "Mine"}</span>
            <span>
              <Md cx={cx} text={o.text} />
            </span>
            <Act cx={cx} k={`open:${i}`} a={o.do} pick={{ on: !!on[i], flip: () => toggleWorkPick(cx.m.id, "open", i) }} />
          </li>
        ))}
      </ul>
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
          {cx.act && (done ? <AheadLine what={`Told ${cx.s.label || "it"}`} /> : <GoBtn cx={cx} k="move" label={mv.done.label} says={mv.done.says} />)}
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
