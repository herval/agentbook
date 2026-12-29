// The thread map (server/rings.ts), on a page of its own (views/people/ThreadMap.tsx): every thread of the range as a
// circle, larger with more steps and in its agent's colour, in an island for each project with the oldest in the middle
// (rings-layout.ts). Over the islands, how many threads each day began, and the agents: a line runs from an agent's part
// of the bar to each of its threads. Pointing at a day, an agent, a project or a thread lights what's of it, and a click
// keeps that lit.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import { queryUrl } from "../../../plugin/shared/api.ts";
import type { RingsQ, StatsRange } from "../../../plugin/shared/api.ts";
import { dur, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { threadHref } from "../../lib/route.ts";
import { onThemeChange } from "../../lib/theme.ts";
import { Bars, count } from "./StatsPlot.tsx";
import { NAME, layoutRings } from "./rings-layout.ts";
import type { Circle, RingsLayout } from "./rings-layout.ts";

type Group = { what: "bar" | "agent" | "project"; i: number };
type One = { what: "thread"; i: number; sub?: number };
type On = Group | One;
const same = (a: On | null, b: On | null) => a?.what === b?.what && a?.i === b?.i && (a as One | null)?.sub === (b as One | null)?.sub;
const isOne = (on: On | null): on is One => on?.what === "thread";
const within = (q: RingsQ, on: Group | null) => (i: number) => !on || q.threads[i][on.what] === on.i;

const colorOf = (q: RingsQ, agent: number) => `var(--rg-${q.agents[agent].color ?? "rest"})`;
const agentName = (a: RingsQ["agents"][number]) => (a.rest ? `${a.rest} more` : a.name);
const projectName = (p: RingsQ["projects"][number]) => (p.rest ? `${p.rest} more` : p.name || "No workspace");
// How many of a name's are lit, in the width all of them take, so nothing moves under the pointer.
const Lit = ({ n, all }: { n: number; all: number }) => <small data-all={count(all)}>{count(n)}</small>;

export function Rings({ range }: { range: StatsRange }) {
  const L = useLoad<RingsQ>(queryUrl("/api/q/stats/rings", { range, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }));
  // Another range keeps what's shown, paler, until its threads come.
  const last = useRef<RingsQ | null>(null);
  if (L.data) last.current = L.data;
  const q = L.data || last.current;
  if (L.error || !q) return <p className="set-none">{L.error || "Loading…"}</p>;
  if (!q.threads.length) return <p className="set-none">{q.range === "all" ? "No threads yet." : `No threads in the last ${q.range} days.`}</p>;
  return <Drawn key={`${q.range} ${q.threads.length} ${q.threads.at(-1).id}`} q={q} old={!L.data} />;
}

// The threads of a group, or all of them, by agent, by project, by day, and by agent on each day.
function tally(q: RingsQ, of: Group | null) {
  const is = within(q, of);
  const [agents, projects, bars, parts] = [q.agents.map(() => 0), q.projects.map(() => 0), q.bars.map(() => 0), q.bars.map(() => q.agents.map(() => 0))];
  q.threads.forEach((t, i) => {
    if (!is(i)) return;
    agents[t.agent]++;
    projects[t.project]++;
    bars[t.bar]++;
    parts[t.bar][t.agent]++;
  });
  return { agents, projects, bars, parts };
}

function Drawn({ q, old }: { q: RingsQ; old: boolean }) {
  // What's pointed at, and what a click kept: a group, whose threads are then the ones to point at, or one thread.
  const [over, setOver] = useState<On | null>(null);
  const [kept, setKept] = useState<Group | null>(null);
  const [pinned, setPinned] = useState<One | null>(null);
  const on = pinned || over || kept;
  const lit = isOne(on) ? kept : on;
  const point = (to: On | null) => setOver((was) => (same(was, to) ? was : to));
  const keep = (to: Group) => {
    setPinned(null);
    setKept((was) => (same(was, to) ? null : to));
  };

  // How many there are of each agent, on each day and in each project, and how many of those are lit.
  const all = useMemo(() => tally(q, null), [q]);
  const counts = useMemo(() => tally(q, lit), [q, lit?.what, lit?.i]);
  // A day pointed at stands out by itself.
  const whole = lit?.what === "bar";
  const parts = (i: number) =>
    all.parts[i].flatMap((n, a) => {
      const is = whole ? n : counts.parts[i][a];
      return [
        { n: is, color: colorOf(q, a) },
        { n: n - is, color: colorOf(q, a), dim: true },
      ];
    });
  // The agents by who makes them, and the rest by themselves.
  const makers: { of: string; agents: number[] }[] = [];
  q.agents.forEach((a, i) => {
    if (i && !a.rest && makers.at(-1).of === a.of) makers.at(-1).agents.push(i);
    else makers.push({ of: a.of, agents: [i] });
  });
  const clear = () => (setPinned(null), setKept(null), point(null));
  const group = (to: Group) => ({
    type: "button" as const,
    "aria-pressed": same(kept, to),
    onClick: () => keep(to),
    onPointerEnter: (e: PointerEvent) => e.pointerType === "mouse" && !pinned && point(to),
    onPointerLeave: () => point(null),
  });

  return (
    <div className={old ? "rg is-old" : "rg"} aria-busy={old} onKeyDown={(e) => e.key === "Escape" && on && (e.preventDefault(), clear())}>
      <Bars bars={q.bars} by={q.by} label={`Threads started by ${q.by}`} of={(_, i) => all.bars[i]} mark={(n) => (Number.isInteger(n) ? count(n) : "")} value={(_, i) => plural(all.bars[i], "thread")} parts={parts} onMark={(i) => (i !== null && setPinned(null), point(i === null ? null : { what: "bar", i }))} />
      <div className="rg-who" role="group" aria-label="Agents">
        {makers.map((m) => (
          <div className="rg-of" key={m.agents[0]}>
            {m.of ? <span>{m.of}</span> : null}
            {m.agents.map((a) => (
              <button className={counts.agents[a] ? "rg-name" : "rg-name is-none"} key={a} {...group({ what: "agent", i: a })}>
                <i style={{ background: colorOf(q, a) }} />
                {agentName(q.agents[a])} <Lit n={counts.agents[a]} all={all.agents[a]} />
              </button>
            ))}
          </div>
        ))}
      </div>
      <Picture
        q={q}
        on={on}
        kept={kept}
        pinned={pinned}
        point={point}
        pin={setPinned}
        keep={keep}
        clear={clear}
        name={(p, style) => (
          <button className={`rg-name${counts.projects[p] ? "" : " is-none"}${over?.what === "project" && over.i === p ? " is-over" : ""}`} key={p} style={style} {...group({ what: "project", i: p })}>
            <span>{projectName(q.projects[p])}</span> <Lit n={counts.projects[p]} all={all.projects[p]} />
          </button>
        )}
      />
    </div>
  );
}

/* ---------- the drawing ---------- */

interface Geo {
  layout: RingsLayout;
  // Where the islands begin, under the bar and what falls from it, and how high all of it is.
  top: number;
  bar: number;
  high: number;
  agents: { x: number; w: number; n: number }[];
  // Where a thread's line leaves the bar.
  from: number[];
}
function geometry(q: RingsQ, W: number, H: number): Geo {
  const [bar, drop] = W < 520 ? [12, 56] : [16, 76];
  const layout = layoutRings(q, W, H && H - bar - drop - 2);
  // An agent's part of the bar is its part of the threads, wide enough to see and to point at.
  const n = q.agents.map((_, a) => q.threads.filter((t) => t.agent === a).length);
  const gaps = q.agents.map((a, i) => (!i ? 0 : a.rest || a.of !== q.agents[i - 1].of ? 8 : 2));
  const free = W - gaps.reduce((x, y) => x + y, 0);
  const small = n.filter((x) => (x / q.threads.length) * free < 4);
  const each = (free - small.length * 4) / (q.threads.length - small.reduce((x, y) => x + y, 0) || 1);
  let x = 0;
  const agents = n.map((k, a) => {
    x += gaps[a];
    const w = (k / q.threads.length) * free < 4 ? 4 : k * each;
    x += w;
    return { x: x - w, w, n: k };
  });
  // Its lines leave in the order of where they go, so they cross each other less.
  const from: number[] = [];
  agents.forEach((g, a) => {
    const mine = q.threads.flatMap((t, i) => (t.agent === a ? [i] : [])).sort((i, j) => layout.threads[i].x - layout.threads[j].x);
    mine.forEach((i, k) => (from[i] = g.x + ((k + 0.5) / mine.length) * g.w));
  });
  return { layout, bar, top: bar + drop, high: Math.ceil(bar + drop + layout.h + 2), agents, from };
}

// The colours as the theme has them now, for a canvas, which knows no variables.
interface Ink {
  ink: string;
  card: string;
  agents: string[];
  font: string;
}
function inkOf(q: RingsQ, at: HTMLElement): Ink {
  const probe = at.appendChild(document.createElement("i"));
  const read = (color: string) => ((probe.style.color = color), getComputedStyle(probe).color);
  const ink = { ink: read("var(--ink)"), card: read("var(--card)"), agents: q.agents.map((_, a) => read(colorOf(q, a))), font: getComputedStyle(at).fontFamily };
  probe.remove();
  return ink;
}
const rgb = (color: string) => (color.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const faded = (color: string, a: number) => `rgb(${rgb(color).join(" ")} / ${a})`;
const isPale = (color: string) => rgb(color).reduce((sum, v, i) => sum + [0.299, 0.587, 0.114][i] * v, 0) > 150;

// As much of its title as a circle has room for, in as few and as large lines as that takes: all of it, or enough to say
// something.
const ENOUGH = 12;
function wordsIn(g: CanvasRenderingContext2D, title: string, r: number, font: string): { px: number; lines: string[] } | null {
  const all = title.split(/\s+/).filter(Boolean);
  const fit = (words: string[], px: number): string[] | null => {
    g.font = `600 ${px}px ${font}`;
    for (let n = 1; n <= words.length; n++) {
      // The room the first and the last of so many lines have, which are the shortest.
      const y = (n * px * 1.12) / 2 - px * 0.12;
      if (y >= r - 2) return null;
      const room = 2 * Math.sqrt((r - 2) ** 2 - y * y);
      const lines = [words[0]];
      for (const w of words.slice(1)) g.measureText(`${lines.at(-1)} ${w}`).width > room ? lines.push(w) : (lines[lines.length - 1] += ` ${w}`);
      if (lines.length <= n && lines.every((l) => g.measureText(l).width <= room)) return lines;
    }
    return null;
  };
  for (let n = Math.min(all.length, 9); n > 0; n--) {
    // Not cut after a word that only leads to the next ("Move the…").
    if (n < all.length && /^(\W+|[a-z]{1,3})$/.test(all[n - 1])) continue;
    const words = n < all.length ? [...all.slice(0, n - 1), `${all[n - 1].replace(/\W+$/, "")}…`] : all;
    if (n < all.length && words.join(" ").length <= ENOUGH) return null;
    if (!fit(words, 9)) continue;
    let px = 9;
    while (px < Math.min(15, r * 0.42) && fit(words, px + 0.5)) px += 0.5;
    return { px, lines: fit(words, px) };
  }
  return null;
}

// What each thread started and wrote to, or was started and written to by, and how often.
interface Ties {
  kids: number[][];
  met: [thread: number, times: number][][];
}
function tiesOf(q: RingsQ): Ties {
  const [kids, met]: [Ties["kids"], Ties["met"]] = [q.threads.map(() => []), q.threads.map(() => [])];
  q.threads.forEach((t, i) => {
    if (t.from !== undefined) kids[t.from].push(i);
    for (const [j, n] of t.talks || []) met[i].push([j, n]), met[j].push([i, n]);
  });
  return { kids, met };
}

// A clean canvas of the picture's size, in the screen's own pixels.
function sheet(canvas: HTMLCanvasElement, W: number, H: number): CanvasRenderingContext2D {
  const dots = Math.min(3, devicePixelRatio || 1);
  canvas.width = Math.round(W * dots);
  canvas.height = Math.round(H * dots);
  const g = canvas.getContext("2d");
  g.scale(dots, dots);
  return g;
}
// The threads named, or all of them: their part of the bar, a line from there to each, whom each started or wrote to,
// and the circles. `strong`: how much the lines show at the bar, in the middle and at the circle.
function draw(g: CanvasRenderingContext2D, q: RingsQ, geo: Geo, ties: Ties, ink: Ink, list: number[], strong: (n: number) => [number, number, number], one?: One): void {
  const { layout, top, bar } = geo;
  const y = (c: Circle) => top + c.y;
  geo.agents.forEach((a, i) => {
    const mine = list.filter((t) => q.threads[t].agent === i);
    if (!mine.length) return;
    const step = a.w / a.n;
    g.fillStyle = ink.agents[i];
    if (mine.length === a.n) g.fillRect(a.x, 0, a.w, bar);
    else for (const t of mine) g.fillRect(geo.from[t] - step / 2, 0, Math.max(0.6, step), bar);
    const fade = g.createLinearGradient(0, bar, 0, top * 1.6);
    strong(mine.length).forEach((v, k) => fade.addColorStop(k / 2, faded(ink.agents[i], v)));
    g.strokeStyle = fade;
    g.lineWidth = Math.max(0.5, Math.min(1.5, step * 2.2));
    for (const t of mine) {
      const c = layout.threads[t];
      const h = y(c) - bar;
      g.beginPath();
      g.moveTo(geo.from[t], bar);
      g.bezierCurveTo(geo.from[t], bar + Math.min(h * 0.62, (top - bar) * 1.15), c.x, y(c) - h * 0.55, c.x, y(c));
      g.stroke();
    }
  });
  const is = new Set(list);
  const between = (a: Circle, b: Circle, n: number) => {
    g.lineWidth = Math.min(2.4, 0.5 + 0.32 * Math.sqrt(n)) * (one ? 1.5 : 1);
    g.beginPath();
    g.moveTo(a.x, y(a));
    g.lineTo(b.x, y(b));
    g.stroke();
  };
  g.strokeStyle = ink.ink;
  g.globalAlpha = one ? 0.85 : 0.32;
  for (const i of list) {
    const c = layout.threads[i];
    for (const sub of layout.subs[i]) between(c, sub, 1);
    for (const j of ties.kids[i]) if (is.has(j) && (!one || i === one.i || j === one.i)) between(c, layout.threads[j], 1);
    for (const [j, n] of ties.met[i]) if (i < j && is.has(j) && (!one || i === one.i || j === one.i)) between(c, layout.threads[j], n);
  }
  g.globalAlpha = 1;
  const dot = (c: Circle, color: string, hollow: boolean) => {
    g.beginPath();
    g.arc(c.x, y(c), hollow ? Math.max(0.7, c.r - 0.5) : c.r, 0, 7);
    g.fillStyle = hollow ? ink.card : color;
    g.fill();
    if (!hollow) return;
    g.strokeStyle = color;
    g.lineWidth = Math.min(1.2, c.r * 0.55);
    g.stroke();
  };
  for (const i of list) {
    const [c, t] = [layout.threads[i], q.threads[i]];
    const color = ink.agents[t.agent];
    dot(c, color, !t.steps);
    for (const sub of layout.subs[i]) dot(sub, color, true);
    const words = c.r >= 17 ? wordsIn(g, t.title, c.r, ink.font) : null;
    if (!words) continue;
    g.fillStyle = isPale(color) ? "#14181f" : "#fff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    words.lines.forEach((l, k) => g.fillText(l, c.x, y(c) + (k - (words.lines.length - 1) / 2) * words.px * 1.12 + 0.5));
  }
  if (!one) return;
  const at = one.sub === undefined ? layout.threads[one.i] : layout.subs[one.i][one.sub];
  g.beginPath();
  g.arc(at.x, y(at), at.r + 2.5, 0, 7);
  g.strokeStyle = ink.ink;
  g.lineWidth = 2;
  g.stroke();
}

// In px: from how wide on the window's height counts, the least it gets of that, and what's under it (what its marks say,
// and the edges).
const [WIDE, LOW, UNDER] = [840, 430, 96];
interface PictureProps {
  q: RingsQ;
  on: On | null;
  kept: Group | null;
  pinned: One | null;
  point: (to: On | null) => void;
  pin: (to: One | null) => void;
  keep: (to: Group) => void;
  clear: () => void;
  name: (project: number, style: CSSProperties) => ReactNode;
}
function Picture({ q, on, kept, pinned, point, pin, keep, clear, name }: PictureProps) {
  const box = useRef<HTMLDivElement>(null);
  const [all, some] = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const [{ W, H }, setSize] = useState({ W: 0, H: 0 });
  const [looks, setLooks] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const W = box.current?.clientWidth;
      if (!W) return; // hidden: what's drawn stays for when it's back
      // On a wide window all of it is in sight at once, but where that would leave too little for it.
      const H = W < WIDE ? 0 : Math.round(Math.max(LOW, W * 0.32, innerHeight - UNDER - box.current.getBoundingClientRect().top - scrollY));
      setSize((was) => (was.W === W && was.H === H ? was : { W, H }));
    };
    measure();
    // Set out again once a window being resized has stopped.
    let soon: ReturnType<typeof setTimeout>;
    const later = () => (clearTimeout(soon), (soon = setTimeout(measure, 120)));
    const watch = new ResizeObserver(later);
    watch.observe(box.current);
    addEventListener("resize", later);
    return () => {
      clearTimeout(soon);
      watch.disconnect();
      removeEventListener("resize", later);
    };
  }, []);
  // Drawn again in another theme's colours, and in a font once that's there.
  useEffect(() => {
    const again = () => setLooks((n) => n + 1);
    const off = onThemeChange(again);
    document.fonts.addEventListener("loadingdone", again);
    return () => {
      off();
      document.fonts.removeEventListener("loadingdone", again);
    };
  }, []);
  const geo = useMemo(() => (W ? geometry(q, W, H) : null), [q, W, H]);
  const ties = useMemo(() => tiesOf(q), [q]);
  const is = within(q, kept);

  useLayoutEffect(() => {
    if (geo) draw(sheet(all.current, W, geo.high), q, geo, ties, inkOf(q, box.current), q.threads.map((_, i) => i), (n) => (n > 600 ? [0.6, 0.2, 0.08] : [0.8, 0.34, 0.13]));
  }, [q, geo, ties, looks]);
  useLayoutEffect(() => {
    if (!geo) return;
    const g = sheet(some.current, W, geo.high);
    if (!on) return;
    const one = isOne(on) ? on : undefined;
    const list = one ? [...new Set([...ties.met[one.i].map(([j]) => j), ...ties.kids[one.i], ...(q.threads[one.i].from !== undefined ? [q.threads[one.i].from] : []), one.i])] : q.threads.flatMap((_, i) => (within(q, on as Group)(i) ? [i] : []));
    draw(g, q, geo, ties, inkOf(q, box.current), list, (n) => (n > 400 ? [0.6, 0.3, 0.16] : [0.9, 0.55, 0.4]), one);
  }, [q, geo, ties, looks, on]);

  // An agent's part of the bar, a project's name, or else the nearest thread or subagent, of those a kept group has. The
  // names let the pointer through to here (agentbook.css): a phone gives a tap beside a button to that button.
  const find = (e: MouseEvent, reach: number): On | null => {
    if (!geo) return null;
    const at = box.current.getBoundingClientRect();
    const [x, y] = [e.clientX - at.left, e.clientY - at.top];
    if (y <= geo.bar + 2) return { what: "agent", i: Math.max(0, geo.agents.findLastIndex((a) => x >= a.x - 1)) };
    const project = [...box.current.querySelectorAll(".rg-name")].map((n) => n.getBoundingClientRect()).findIndex((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
    if (project >= 0) return { what: "project", i: project };
    let best: One | null = null;
    let far = reach;
    const near = (c: Circle, one: One) => {
      const d = Math.hypot(c.x - x, geo.top + c.y - y) - c.r;
      if (d < far) [far, best] = [d, one];
    };
    geo.layout.threads.forEach((c, i) => {
      if (!is(i)) return;
      near(c, { what: "thread", i });
      geo.layout.subs[i].forEach((s, sub) => near(s, { what: "thread", i, sub }));
    });
    return best;
  };
  const own = (e: MouseEvent) => !(e.target as HTMLElement).closest("button, a, .rg-card");
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || !own(e)) return;
    const hit = find(e, 5);
    box.current.style.cursor = hit ? "pointer" : "";
    if (!pinned) point(hit);
  };
  const click = (e: MouseEvent) => {
    if (!own(e)) return;
    const hit = find(e, 12);
    if (!hit) return clear();
    if (isOne(hit)) pin(same(hit, pinned) ? null : hit);
    else keep(hit);
  };
  // The arrow keys go from thread to thread, by when they began.
  const key = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (e.key === "Enter" && isOne(on)) location.hash = threadHref(q.threads[on.i].id);
    if (!by) return;
    e.preventDefault();
    pin(null);
    let i = isOne(on) ? on.i + by : q.threads.length - 1;
    while (i >= 0 && i < q.threads.length && !is(i)) i += isOne(on) ? by : -1;
    if (q.threads[i]) point({ what: "thread", i });
  };
  return (
    <>
      <div
        className={on ? "rg-pic is-on" : "rg-pic"}
        ref={box}
        style={{ height: geo?.high }}
        role="group"
        aria-label="Threads by project"
        tabIndex={0}
        onPointerMove={move}
        onPointerLeave={(e) => e.pointerType === "mouse" && !pinned && point(null)}
        onClick={click}
        onKeyDown={key}
        onBlur={(e) => e.target === e.currentTarget && !pinned && point(null)}
      >
        <canvas ref={all} />
        <canvas ref={some} />
        {geo?.layout.islands.map((o, p) => name(p, { left: o.x, top: geo.top + o.y - NAME, maxWidth: o.room + 6 }))}
        <div role="status">{geo && isOne(on) ? <About q={q} geo={geo} ties={ties} one={on} W={W} pinned={!!pinned} /> : null}</div>
      </div>
      {geo ? <Key q={q} geo={geo} ties={ties} /> : null}
    </>
  );
}

// What a circle is: its thread, or the subagent of one.
function About({ q, geo, ties, one, W, pinned }: { q: RingsQ; geo: Geo; ties: Ties; one: One; W: number; pinned: boolean }) {
  const t = q.threads[one.i];
  const sub = one.sub === undefined ? null : t.subs[one.sub];
  const c = sub ? geo.layout.subs[one.i][one.sub] : geo.layout.threads[one.i];
  const [x, y] = [(c.x / W) * 100, geo.top + c.y];
  const above = y - c.r > 170;
  const day = new Date(t.at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(new Date(t.at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  const where = t.where || (q.projects[t.project].rest ? "" : projectName(q.projects[t.project]));
  const wrote = ties.met[one.i].reduce((n, [, k]) => n + k, 0);
  return (
    <div className={`rg-card${above ? "" : " is-under"}${pinned ? " is-pinned" : ""}`} style={{ left: `${x}%`, top: above ? y - c.r : y + c.r, "--at": `${-x}%` } as CSSProperties}>
      <b>{sub ? sub.title : t.title}</b>
      <span>
        <i style={{ background: colorOf(q, t.agent) }} />
        {[t.who || agentName(q.agents[t.agent]), where].filter(Boolean).join(" · ")}
      </span>
      <span>{(sub ? [sub.ms === null ? "" : dur(sub.ms)] : [day, t.steps ? plural(t.steps, "step") : "", t.subs ? plural(t.subs.length, "subagent") : ""]).filter(Boolean).join(" · ")}</span>
      {sub ? <span>Subagent of {t.title}</span> : null}
      {!sub && t.from !== undefined ? <span>Started by {q.threads[t.from].title}</span> : null}
      {!sub && wrote ? <span>{plural(wrote, "message")} with {ties.met[one.i].length === 1 ? q.threads[ties.met[one.i][0][0]].title : plural(ties.met[one.i].length, "thread")}</span> : null}
      {pinned ? <a href={threadHref(t.id)}>Open thread</a> : null}
    </div>
  );
}

// How large 10, 100 and 1,000 steps are here, and what the other marks say, when there are any.
function Key({ q, geo, ties }: { q: RingsQ; geo: Geo; ties: Ties }) {
  const { k, least } = geo.layout;
  const sizes = [10, 100, 1000].map((n) => ({ n, r: Math.max(least, k * Math.sqrt(n)) })).filter((s) => s.r <= 22);
  const mark = (r: number, inside: ReactNode) => (
    <svg width={2 * r + 2} height={2 * r + 2} viewBox={`${-r - 1} ${-r - 1} ${2 * r + 2} ${2 * r + 2}`} aria-hidden="true">
      {inside}
    </svg>
  );
  return (
    <div className="rg-key">
      {sizes.map((s, i) => (
        <span key={s.n}>
          {mark(s.r, <circle r={s.r} />)}
          {count(s.n)}
          {i === sizes.length - 1 ? " steps" : ""}
        </span>
      ))}
      {q.threads.some((t) => !t.steps || t.subs) ? (
        <span>
          {mark(4, <circle className="is-ring" r={4} />)}
          Subagent, or no steps
        </span>
      ) : null}
      {q.threads.some((t) => t.subs) || ties.kids.some((x) => x.length) || ties.met.some((x) => x.length) ? (
        <span>
          <i />
          Started or messaged
        </span>
      ) : null}
    </div>
  );
}
