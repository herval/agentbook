// The map: a box for each step and approval, and the arrows between them, measured once the boxes are on the page. It
// shows a pipeline that can't be changed here, and a run from before runs had a thread.
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../Icon.tsx";
import { labels } from "./data.ts";
import { wire, type Box, type Diagram, type Point } from "./diagram.ts";

// `start`: what Start says of its schedule, "" while there's none. `line`: what a box says under its name. `chip`: and
// beside it.
export function Drawing({ map, start = "", active, line, chip, onPick }: {
  map: Diagram; start?: string; active: string;
  line: (p: Point) => ReactNode; chip?: (p: Point) => ReactNode; onPick: (key: string) => void;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [arrows, setArrows] = useState<(string | null)[]>([]);
  const mark = useId();
  useLayoutEffect(() => {
    const div = board.current;
    const buttons = Array.from(div.querySelectorAll<HTMLElement>("[data-point]"));
    function draw() {
      const boxes = new Map<string, Box>();
      for (const el of buttons) boxes.set(el.dataset.point, { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
      let lane = 0;
      const width = div.clientWidth;
      const sequence = map.points.map((p) => p.key);
      const next = map.edges.map((e) => {
        const a = boxes.get(e.from), b = boxes.get(e.to);
        if (!a || !b) return null;
        const adjacent = sequence.indexOf(e.to) === sequence.indexOf(e.from) + 1;
        return wire(a, b, adjacent, adjacent ? 0 : lane++, width);
      });
      setArrows((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    }
    const observer = new ResizeObserver(draw);
    observer.observe(div);
    for (const el of buttons) observer.observe(el);
    draw();
    return () => observer.disconnect();
  }, [map, !!start]);
  useLayoutEffect(() => {
    const el = board.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    const container = board.current?.parentElement;
    if (!el || !container) return;
    const pos = el.offsetTop - container.scrollTop;
    if (pos < 8 || pos + el.offsetHeight > container.clientHeight - 10) container.scrollTop = el.offsetTop - container.clientHeight / 2 + el.offsetHeight / 2;
  }, [active]);
  return (
    <div className="pipe-canvas">
      <div className="pipe-drawing" role="group" aria-label="Steps" ref={board}>
        <svg aria-hidden="true" className="pipe-wires">
          <defs>
            {["muted", "active", "used"].map((c) => (
              <marker key={c} id={mark + c} orient="auto" markerWidth="8" markerHeight="8" refX="5" refY="3" markerUnits="userSpaceOnUse">
                <path className={c} fill="currentColor" d="M0 0L6 3 0 6z" />
              </marker>
            ))}
          </defs>
          {map.edges.map((e, i) => {
            const color = e.taken ? "used" : e.from === active ? "active" : "muted";
            return arrows[i] && <path key={i} className={color} fill="none" stroke="currentColor" strokeWidth={e.taken ? 2.5 : 1.6} strokeDasharray={e.condition && !e.taken ? "5 4" : undefined} d={arrows[i]} markerEnd={`url(#${mark + color})`} />;
          })}
        </svg>
        {map.points.map((point) => {
          const { key, stage, title, gate, status } = point;
          if (key === "start" && start) return <button type="button" key={key} data-point={key} aria-pressed={active === key} className="pipe-node pipe-start" onClick={() => onPick(key)}>
            <span className="pipe-step"><Icon name="clock" /></span>
            <span className="pipe-row-text"><strong>{title}</strong><span className="pipe-line">{start}</span></span>
          </button>;
          if (point.terminal) return <span data-point={key} key={key} className={`pipe-end ${status || ""}`}>{title}</span>;
          return <button type="button" key={key} data-point={key} aria-pressed={active === key}
            className={`pipe-node ${gate ? "gate" : ""} is-${status || "pending"}`} onClick={() => onPick(key)}>
            <span className="pipe-step">
              {status === "succeeded" ? <Icon name="check" /> : status === "failed" || status === "rejected" ? <Icon name="alert" /> :
                gate ? <Icon name="hand" /> : !stage ? <Icon name="agents" /> : stage.scope ? <Icon name="grid" /> : String(point.order).padStart(2, "0")}
            </span>
            <span className="pipe-row-text">
              <strong>{title}</strong>
              <span className="pipe-line">{line(point)}</span>
            </span>
            {chip?.(point)}
          </button>;
        })}
      </div>
    </div>
  );
}

// How a step or an approval is going, or what kind of box one is.
export const stateOf = ({ status, visits = 0, role }: Point) => [status ? labels[status] : role, visits > 1 && `${visits} visits`].filter(Boolean).join(" · ");
