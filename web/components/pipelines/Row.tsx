// A pipeline as a row of faces, drawn: a step's agent or the person at an approval, joined by the ways between them. Where
// each goes, and how each stands in a run, is row.ts's to say. On a run's feed card, on its thread, in the strip that
// stays at the top of that as you scroll (Run.tsx has those), and in the editor.
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "../Icon.tsx";
import { drawn } from "./row.ts";
import type { Drawing, Plan, Size, Stands, Stop } from "./row.ts";
import "./row.css";

const BADGE = { needs: "hand", bad: "alert", off: "stop", done: "check" } as const;
const BIG = new Set<string>(["now", "needs", "bad"]);

export interface Face {
  face: ReactNode;
  name: string;
  // What's under its name.
  note?: ReactNode;
  title?: string;
}
interface Props {
  plan: Plan;
  size: Size;
  // How each stands, and the ways taken, in a run.
  how?: Map<string, Stands>;
  ways?: { taken: Set<string>; live: string };
  // The one before the first step, by the key "": the run itself, or how the pipeline starts.
  first?: Face;
  of: (stop: Stop) => Face;
  // The one that's open, with a mark under the row where what it has is (`tip`).
  at?: string;
  tip?: boolean;
  // The one to keep in view.
  on?: string;
  // Where one goes: to a page, or else to `pick`.
  href?: (key: string) => string | null;
  pick?: (key: string) => void;
  // What else is drawn over the lines.
  over?: (d: Drawing) => ReactNode;
}

export function Row({ plan, size, how, ways, first, of, at, tip = false, on = at, href, pick, over }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    const read = () => setWidth(el.clientWidth);
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const d = drawn(plan, size, width, { first: !!first, big: (key) => BIG.has(how?.get(key)?.k) });
  const colOf = (key: string) => (key ? plan.stops.find((s) => s.key === key)?.c : first ? -1 : undefined);
  // A row wider than its place fades at the ends that go on, and the mark stays under the face it's of.
  const edges = () => {
    const el = box.current;
    el.toggleAttribute("data-more-l", el.scrollLeft > 1);
    el.toggleAttribute("data-more-r", el.scrollLeft + el.clientWidth < d.wide - 1);
    const c = colOf(at);
    if (!mark.current || c == null) return;
    const x = d.x(c) + Math.max(0, el.clientWidth - d.wide) / 2 - el.scrollLeft;
    mark.current.style.left = `${x}px`;
    mark.current.style.visibility = x < 8 || x > el.clientWidth - 8 ? "hidden" : "";
  };
  useLayoutEffect(() => {
    const c = colOf(on);
    if (width && c != null) box.current.scrollLeft = d.x(c) - width / 2;
  }, [on, width, d.wide]);
  useLayoutEffect(edges);

  const node = (key: string, c: number, l: number, { face, name, note, title }: Face) => {
    const { k = "", n = 0 } = key ? how?.get(key) || {} : {};
    const badge = BADGE[k as keyof typeof BADGE];
    const to = href?.(key);
    const inner = (
      <>
        <span className="pw-face">
          {face}
          {badge && (
            <i className="pw-badge">
              <Icon name={badge} />
            </i>
          )}
          {n > 1 && <b className="pw-n">{n}</b>}
        </span>
        <span className="pw-name">{name}</span>
        {note}
      </>
    );
    const p = { className: `pw-node${k ? ` is-${k}` : ""}`, "data-step": key, title: title || name, style: { left: d.x(c) - d.w / 2, top: d.y(l) - d.av / 2 } };
    if (to) return <a key={key} {...p} href={to} aria-current={at === key ? "page" : undefined}>{inner}</a>;
    if (!pick) return <span key={key} {...p}>{inner}</span>;
    return <button key={key} type="button" {...p} aria-pressed={at === key} onClick={() => pick(key)}>{inner}</button>;
  };
  const wires = d.wires.map((w) => ({ ...w, taken: !!ways?.taken.has(w.key), live: ways?.live === w.key }));
  return (
    <>
      <div className={`pw-line pw-line--${size}`} ref={box} onScroll={edges}>
        <div className="pw-in" data-tight={size === "thread" && d.w < 90 ? "" : undefined} style={{ width: d.wide, height: d.high, "--w": `${d.w}px`, "--av": `${d.av}px` } as React.CSSProperties}>
          <svg className="pw-wires" viewBox={`0 0 ${d.wide} ${d.high}`} aria-hidden="true">
            {/* The ways taken over those that weren't. */}
            {wires.sort((a, b) => Number(a.taken) - Number(b.taken)).map((w) => {
              const cls = [w.over && "is-over", w.taken && "is-taken", w.live && "is-live"].filter(Boolean).join(" ");
              return [<path key={w.key} className={cls} d={w.d} />, w.tip && <path key={`${w.key} tip`} className={`pw-tip ${cls}`} d={w.tip} />];
            })}
          </svg>
          {first && node("", -1, 0, first)}
          {plan.stops.map((s) => node(s.key, s.c, s.l, of(s)))}
          {over?.(d)}
        </div>
      </div>
      {tip && <i className="pw-at" ref={mark} />}
    </>
  );
}
