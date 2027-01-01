// The feed as pictures (agentbook.feedView "pictures"): a wall of pins in columns, one for each thing it lists, to
// browse posts by sight. A pin has one cover, never all its post's pictures (lib/pins.ts picks it): the latest picture
// its agent showed, or a chart, diagram, numbers or table it made. One with none of those has its words for a cover: its
// workspace, title and what it last said, large, on its workspace's colour (its agent's, with no workspace). Under the
// cover, its title, who and when. A click opens the post; the count on a cover opens the rest of its pictures in the
// viewer. Needs you and Running are chips on a picture, or over what's drawn, and Archive is in the corner on hover.
import { memo, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { agentName, threadLabelled } from "../../lib/agents.ts";
import { ago, groupStyle, hueVars, pageStyle } from "../../lib/format.ts";
import { useNow } from "../../lib/hooks.ts";
import { postPics } from "../../lib/markdown.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { columnsFor, coverPic, placePins, shownRatio } from "../../lib/pins.ts";
import type { CoverPic } from "../../lib/pins.ts";
import { flowResultHref, pageHref, taskHref, theirThingHref, threadHref } from "../../lib/route.ts";
import type { FlowCard } from "../../../plugin/shared/api.ts";
import { useApp } from "../../lib/store.ts";
import { showsAsLive, showsAsNeeds } from "../../lib/sub-status.ts";
import type { FeedList, FPostRow, LaunchRow, PageRow, TaskRow, TheirCard, Thread } from "../../lib/types.ts";
import { openFiles, viewerFile } from "../../lib/viewer.ts";
import { lastSaid, plainLine } from "../../../plugin/shared/last-said.ts";
import type { Attachment as AttachmentRec } from "../../../plugin/shared/types.ts";
import { Avatar, ThingFace } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { THEIRS, TheirAvatar } from "../../components/people/TheirCard.tsx";
import { unpictured } from "../../lib/their-text.ts";
import { WChart } from "../../components/pages/widgets.tsx";
import type { ChartData } from "../../components/pages/widgets.tsx";
import { postHref } from "../../components/post/FeedPostCard.tsx";
import { StatusChip } from "../../components/post/TaskFeedCard.tsx";
import { Hl } from "../../components/post/util.tsx";
import { archivable, archiveThread } from "../../components/thread/Actions.tsx";
import { isPicFile } from "../../components/thread/FileChip.tsx";
import { shapePic } from "../../components/thread/reply-made.tsx";
import { Attachment } from "../../components/thread/Results.tsx";
import { wsOfThread } from "../../components/thread/Side.tsx";
import { Diagram } from "../../components/visual/Diagram.tsx";
import { MovedNumbers } from "../../components/visual/MovedNumbers.tsx";
import { PageThumb } from "../../components/visual/PageThumb.tsx";
import type { DiagramIn } from "../../lib/visual.ts";
import { Who } from "./board-parts.tsx";

// Each picture's height for its width, once it has loaded: its pin has its room from the start the next time.
const ratios = new Map<string, number>();

function Picture({ url, alt, broke }: { url: string; alt: string; broke: () => void }) {
  const [r, setR] = useState(ratios.get(url));
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      style={{ aspectRatio: `1 / ${shownRatio(r)}` }}
      onLoad={(e) => {
        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
        if (!w || !h) return;
        ratios.set(url, h / w);
        setR(h / w);
      }}
      onError={broke}
    />
  );
}

// What isn't a picture but shows as one: its data drawn, cut off below when it's long.
const Made = ({ children }: { children: ReactNode }) => (
  <div className="pin-made" inert>
    {children}
  </div>
);
const MADE = ["chart", "diagram", "metric", "table"];
function madeBy(t: Thread): ReactNode {
  const atts = Object.values(t.attachments || {})
    .filter((a) => MADE.includes(a.type))
    .sort((a, b) => MADE.indexOf(a.type) - MADE.indexOf(b.type) || String(b.updated || "").localeCompare(String(a.updated || "")));
  const drawn = atts.find((a) => a.type === "chart" || a.type === "diagram");
  if (drawn) return <Attachment a={drawn} s={t} />;
  for (const m of [...(t.last_messages || [])].reverse()) {
    const sh = m.shape;
    if (sh?.chart) return <WChart d={sh.chart as ChartData} title={sh.chart.title as string} />;
    if (sh?.diagram) return <Diagram dg={sh.diagram as DiagramIn} title={sh.diagram.title as string} />;
    if (sh?.compare?.numbers?.length) return <MovedNumbers nums={sh.compare.numbers.slice(0, 3)} />;
  }
  return atts[0] ? <Attachment a={atts[0]} s={t} /> : null;
}

// A pin: its cover, what's on it, and under it its title, who and when. With no picture its cover is its words, and the
// title isn't said twice.
interface PinIs {
  id: string;
  href?: string;
  title: string;
  said?: string | null;
  // Its workspace, over its title when its cover is its words.
  place?: string | null;
  cover?: ReactNode;
  // Its cover is drawn, so a chip goes over it and not on it, where it would hide what it says.
  drawn?: boolean;
  chip?: ReactNode;
  // The rest of its pictures, and what opens them.
  more?: { n: number; open: () => void } | null;
  archive?: (() => void) | null;
  who: ReactNode;
  at: string | null | undefined;
  unread?: boolean;
  style?: CSSProperties;
}
function Pin({ id, href, title, said, place, cover, drawn, chip, more, archive, who, at, unread, style }: PinIs) {
  const words = !cover;
  const To = href ? "a" : "div";
  const inside = cover || (
    <span className="pin-words">
      {chip}
      {place ? <small>{place}</small> : null}
      <b>
        <Hl text={title} />
      </b>
      {said ? <span>{plainMentions(said)}</span> : null}
    </span>
  );
  return (
    <article className={`pin${words ? " pin--words" : ""}`} data-pin={id} style={style}>
      <div className="pin-cover">
        {!words && chip ? <div className={drawn ? "pin-over" : "pin-on"}>{chip}</div> : null}
        <To className="pin-open" {...(href ? { href } : {})} {...(words ? {} : { tabIndex: -1, "aria-hidden": true })}>
          {inside}
        </To>
        {more ? (
          <button className="pin-more" type="button" title={`${more.n} pictures`} aria-label={`${more.n} pictures`} onClick={more.open}>
            <Icon name="image" />
            {more.n}
          </button>
        ) : null}
        {archive ? (
          <button className="pin-x" type="button" title="Archive" aria-label={`Archive ${title}`} onClick={archive}>
            <Icon name="archive" />
          </button>
        ) : null}
      </div>
      {!words && (
        <To className="pin-t" {...(href ? { href } : {})}>
          <Hl text={title} />
        </To>
      )}
      <div className="pin-by">
        {who}
        {at ? (
          <time className={unread ? "time--unread" : undefined} dateTime={at}>
            {ago(at)}
          </time>
        ) : null}
      </div>
    </article>
  );
}
const Running = ({ says = "Running" }: { says?: string }) => (
  <span className="chip pin-live">
    <i className="pulse" />
    {says}
  </span>
);

const picsOf = (t: Thread) => (t.last_pictures || []).filter(isPicFile);
const coverUrl = (c: CoverPic, t: Thread) => (c.id ? `/api/files/${encodeURIComponent(c.id)}` : shapePic(c.named, postPics(t)));

// (`minute` draws each again once a minute, for how long ago: they're memoized, as the cards are.)
const ThreadPin = memo(function ThreadPin({ t }: { t: Thread; minute?: number }) {
  const needs = useApp((st) => showsAsNeeds(t, st) || (t.open_questions || 0) > 0);
  const live = useApp((st) => showsAsLive(t, st));
  const [broke, setBroke] = useState("");
  const pics = picsOf(t);
  const pic = coverPic(t, pics);
  const url = pic && coverUrl(pic, t);
  const made = url && url !== broke ? null : madeBy(t);
  const title = t.title || threadLabelled(t) || "Untitled thread";
  const said = lastSaid(t);
  useApp((st) => st.data?.workspaces);
  const ws = wsOfThread(t);
  return (
    <Pin
      id={`thread:${t.id}`}
      href={threadHref(t.id)}
      title={title}
      said={said === title ? null : said}
      place={ws?.name}
      cover={url && url !== broke ? <Picture url={url} alt={pic.alt} broke={() => setBroke(url)} /> : made ? <Made>{made}</Made> : null}
      drawn={!!made}
      chip={needs ? <span className="chip chip--sun">Needs you</span> : live ? <Running /> : null}
      more={pics.length > 1 ? { n: Math.max(t.pictures || 0, pics.length), open: () => openFiles(pics.map(viewerFile), Math.max(0, pics.findIndex((f) => f.id === pic?.id)), t.id) } : null}
      archive={archivable(t) ? () => void archiveThread(t.id, true, true) : null}
      who={<Who t={t} />}
      at={t.notable_at || t.updated || t.started}
      unread={!!t.unread}
      style={ws ? groupStyle(ws) : t.talk ? undefined : hueVars(t.agent)}
    />
  );
});

const PostPin = memo(function PostPin({ p }: { p: FPostRow; minute?: number }) {
  const [broke, setBroke] = useState(false);
  const pic = broke ? null : p.images[0];
  const block = p.blocks.find((b) => MADE.includes(b.type));
  const lines = p.text.split("\n");
  return (
    <Pin
      id={`fpost:${p.id}`}
      href={postHref(p.id)}
      title={p.title || lines[0]}
      said={plainLine(p.title ? p.text : lines.slice(1).join("\n"))}
      cover={
        pic ? (
          <Picture url={pic.url} alt={pic.caption || ""} broke={() => setBroke(true)} />
        ) : block ? (
          <Made>
            <Attachment a={{ key: "0", type: block.type, title: block.title || null, data: block.data } as unknown as AttachmentRec} s={{ id: "", mine: false } as unknown as Thread} />
          </Made>
        ) : null
      }
      drawn={!pic}
      chip={p.asks ? <span className="chip chip--sun">Needs you</span> : p.state === "running" ? <Running /> : p.state === "failed" ? <span className="chip chip--off">Failed</span> : null}
      more={p.images.length > 1 ? { n: p.images.length, open: () => openFiles(p.images.map((m) => ({ id: m.url, url: m.url, image: true, name: "", title: m.caption || p.title })), 0) } : null}
      who={
        <>
          {p.poster.agent ? <Avatar agent={p.poster.agent} size="av--xs" /> : <Icon name="plug" />}
          <b>{p.poster.name}</b>
        </>
      }
      at={p.moved}
      style={p.poster.agent ? hueVars(p.poster.agent) : undefined}
    />
  );
});

const PagePin = memo(function PagePin({ p }: { p: PageRow; minute?: number }) {
  return (
    <Pin
      id={`page:${p.id}`}
      href={pageHref(p)}
      title={p.title}
      cover={<PageThumb p={p} changed={new Set((p.last?.changes || []).map((c) => c.id).filter(Boolean))} />}
      who={
        <>
          <ThingFace kind="page" of={p} className="pg-ico" />
          <b>Page</b>
        </>
      }
      at={p.moved || p.updated}
      style={pageStyle(p)}
    />
  );
});

const TaskPin = memo(function TaskPin({ t }: { t: TaskRow; minute?: number }) {
  return (
    <Pin
      id={`task:${t.id}`}
      href={taskHref(t)}
      title={t.text}
      said={plainLine(t.note || "")}
      chip={<StatusChip t={t} />}
      who={
        <>
          <Icon name="check" />
          <b>Task</b>
        </>
      }
      at={t.moved || t.at}
    />
  );
});

const TheirPin = memo(function TheirPin({ c }: { c: TheirCard; minute?: number }) {
  const going = c.type === "thread" && (c.state === "working" || c.state === "waiting" || c.busy);
  return (
    <Pin
      id={`their:${c.id}`}
      href={theirThingHref(c.username, c.rid)}
      title={c.title || "Untitled"}
      said={plainLine(String(unpictured(c.last?.text || c.text || "")))}
      chip={going ? <Running /> : null}
      who={
        <>
          <TheirAvatar c={c} size="av--xs" />
          <b>{c.name || `@${c.username}`}</b>
        </>
      }
      at={c.updated || c.started}
      style={THEIRS}
    />
  );
});

function LaunchPin({ l }: { l: LaunchRow }) {
  return (
    <Pin
      id={`launch:${l.id}`}
      title={l.teleport ? l.prompt.replace(/^https:\/\//, "") : plainMentions(l.prompt.split("\n")[0])}
      chip={l.error ? <span className="chip launch-failed">Couldn't start</span> : l.waiting ? <span className="chip chip--off">Waits for {l.waiting}</span> : <Running says="Starting" />}
      who={
        <>
          <Avatar agent={l.agent} size="av--xs" />
          <b>{agentName(l.agent)}</b>
        </>
      }
      at={l.at}
      style={hueVars(l.agent)}
    />
  );
}

// About how tall a pin is for its width, to keep the columns even: its cover, then its title and who.
const UNDER = 0.3;
const WORDS = 0.75;
function tallOf(k: string, rec: FeedList["records"][string]): number {
  if (k.startsWith("thread:")) {
    const t = rec as Thread;
    const pic = coverPic(t, picsOf(t));
    return pic ? shownRatio(ratios.get(coverUrl(pic, t))) + UNDER : WORDS;
  }
  if (k.startsWith("fpost:")) {
    const pic = (rec as unknown as FPostRow).images[0];
    return pic ? shownRatio(ratios.get(pic.url)) + UNDER : WORDS;
  }
  return WORDS;
}
function pinOf(k: string, rec: FeedList["records"][string], minute: number): ReactNode {
  if (k.startsWith("thread:")) return <ThreadPin key={k} t={rec as Thread} minute={minute} />;
  if (k.startsWith("fpost:")) return <PostPin key={k} p={rec as unknown as FPostRow} minute={minute} />;
  if (k.startsWith("result:")) {
    const r = rec as FlowCard;
    return <Pin key={k} id={k} href={flowResultHref(r.routine, r.id)} title={r.name} said={r.summary} who={<><Icon name="code" /><b>{r.status}</b></>} at={r.at} />;
  }
  if (k.startsWith("page:")) return <PagePin key={k} p={rec as unknown as PageRow} minute={minute} />;
  if (k.startsWith("task:")) return <TaskPin key={k} t={rec as unknown as TaskRow} minute={minute} />;
  if (k.startsWith("their:")) return <TheirPin key={k} c={rec as unknown as TheirCard} minute={minute} />;
  if (k.startsWith("launch:")) return <LaunchPin key={k} l={rec as unknown as LaunchRow} />;
  return null;
}

export function PictureWall({ feed: F }: { feed: FeedList }) {
  const ref = useRef<HTMLElement | null>(null);
  const [columns, setColumns] = useState(0);
  const placed = useRef({ of: "", at: new Map<string, number>() });
  const minute = useNow(60_000);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => el.clientWidth && setColumns(columnsFor(el.clientWidth));
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // Another list, or other columns: every pin finds its place again.
  const of = `${columns}:${F.ask}`;
  if (placed.current.of !== of) placed.current = { of, at: new Map() };
  const keys = F.list.filter((k) => F.records[k]);
  const cols = columns ? placePins(keys.map((k) => ({ key: k, tall: tallOf(k, F.records[k]) })), columns, placed.current.at) : [];
  return (
    <section className="wall" ref={ref} aria-label="Pictures">
      {cols.map((list, i) => (
        <div className="wall-col" key={i}>
          {list.map((j) => pinOf(keys[j], F.records[keys[j]], minute))}
        </div>
      ))}
    </section>
  );
}
