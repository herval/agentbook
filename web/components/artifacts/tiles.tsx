// A tile each for what Artifacts lists (views/artifacts/Artifacts.tsx): a page or a dashboard drawn from its first
// widgets, an app, a canvas or slides as a window with a picture of it, a doc as how it starts. Under it, its type and
// title, what it is, what's going on with it, and when it last changed.
import { threadLabelled, threadName } from "../../lib/agents.ts";
import { agentOf, knownRow, personOf, threadRow, useApp } from "../../lib/store.ts";
import { ago, hueVars, listText, pageStyle, plural } from "../../lib/format.ts";
import { artType } from "../../lib/artifacts.ts";
import type { ArtRow } from "../../lib/artifacts.ts";
import { pageHref } from "../../lib/route.ts";
import { sharedAt, sharedSays } from "../../lib/shared.ts";
import type { SharedRow } from "../../../plugin/shared/api.ts";
import type { NoteRow, Question, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, ThingFace } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { noteById } from "../notes/store.ts";
import { PageAvatars } from "../pages/head.tsx";
import { byName, pageLive, pageLiveText, pageWaits, routineFailing, when } from "../pages/pages.ts";
import type { PageRec } from "../pages/pages.ts";
import { PageThumb } from "../visual/PageThumb.tsx";
import type { PublicCopy } from "../../../plugin/shared/types.ts";
import { ArtifactThumb } from "./ArtifactThumb.tsx";

function PageNow({ p }: { p: PageRec }) {
  useApp((s) => s.rows);
  const waits = pageWaits(p);
  const live = p.archived ? [] : pageLive(p);
  const bad = !p.archived && (p.routines || []).find(routineFailing);
  return (
    <>
      {waits ? <span className="st-pill st-pill--needs">{waits === 1 ? "Waits for your OK" : `${waits} wait for your OK`}</span> : null}
      {live.length === 1 ? (
        <span className="st-pill" style={hueVars(live[0].agent)} title={live[0].title}>
          <Avatar agent={live[0].agent} size="av--xs" />
          <span className="st-who">{live[0].label}</span>
          <i className="pulse" />
        </span>
      ) : live.length ? (
        <span className="st-pill" title={pageLiveText(live)[1]}>
          {live.length} live
          <i className="pulse" />
        </span>
      ) : bad ? (
        <span className="st-pill st-pill--err">
          <Icon name="alert" />
          <span className="st-who">{bad.name} fails</span>
        </span>
      ) : null}
    </>
  );
}

// Who sees one of yours: people elsewhere, by its public copy (server/api/public-site.ts); else the people on it, or only you.
type Seen = { version: number; site?: PublicCopy | null };
function SeenBy({ x, people }: { x: Seen; people: string[] }) {
  const c = x.site && !x.site.off ? x.site : null;
  if (c)
    return (
      <span className="at-seen">
        <Icon name={c.listed ? "globe" : "link"} />
        {c.v < x.version ? `Version ${c.v} of ${x.version} published` : c.listed ? "On your profile" : "People with the link"}
      </span>
    );
  if (!people.length)
    return (
      <span className="at-seen">
        <Icon name="lock" />
        Only you
      </span>
    );
  const names = people.slice(0, 2).map((u) => personOf(u)?.display_name || `@${u}`);
  return (
    <span className="at-seen">
      <span className="avs">
        {people.slice(0, 3).map((u) => (
          <PersonAvatar key={u} who={u} size="av--xs" />
        ))}
      </span>
      <span className="st-who">{listText(people.length > 2 ? [...names, `${people.length - 2} more`] : names)}</span>
    </span>
  );
}

// What type it is, quietly, with its icon.
function TypeWord({ type }: { type: ArtRow["type"] }) {
  const t = artType(type);
  return (
    <span className="at-type">
      <Icon name={t.ico} />
      {t.one}
    </span>
  );
}

// A page, as a thumbnail drawn from its first widgets, what changed lately
// lit, then its title and what it is, who keeps it, and when it last changed.
export function PageTile({ p, type }: { p: PageRec; type: ArtRow["type"] }) {
  const sub = p.about || (p.last?.summary ? `v${p.version}: ${p.last.summary}` : "");
  const fresh = Date.now() - Date.parse(p.moved || p.updated || "0") < 86400e3;
  const changed = new Set<string>(fresh ? (p.last?.changes || []).map((c) => c.id).filter(Boolean) : []);
  const tip = `v${p.version}, ${when(p.updated)}, by ${byName(p, p.last?.by)}${p.last?.summary ? `: ${p.last.summary}` : ""}`;
  return (
    <a className={`pg-tile${p.archived ? " is-off" : ""}`} href={pageHref(p)} style={pageStyle(p)} title={tip}>
      {p.kind === "artifact" ? <ArtifactThumb p={p} /> : <PageThumb p={p} changed={changed} />}
      <span className="pg-tile-b">
        <span className="ls-t">
          <ThingFace kind="page" of={p} className="pg-ico" />
          <b>{p.title}</b>
        </span>
        <span className="ls-sub">
          {p.mine ? "" : `@${p.owner || "?"}'s · `}
          {sub}
        </span>
        <span className="pg-tile-f">
          <TypeWord type={type} />
          <PageNow p={p} />
          {changed.size ? <span className="st-pill">{changed.size} changed</span> : null}
          {p.mine ? (
            <SeenBy x={p} people={(p.contributors || []).map((c) => c.user)} />
          ) : (
            <span className="ls-avs">
              <PageAvatars p={p} />
            </span>
          )}
          <time>{ago(p.updated)}</time>
        </span>
      </span>
    </a>
  );
}

// A page or a doc of someone on another agentbook, shared with you: how a doc starts, or a page's emoji in its window.
export function SharedTile({ x, type, href }: { x: SharedRow; type: ArtRow["type"]; href: string }) {
  const title = x.title || "Untitled";
  return (
    <a className="pg-tile" href={href} data-shared={x.id}>
      {x.kind === "note" ? (
        <span className="vz-pt-thumb at-doc">
          <span className="at-sheet">
            <b>{title}</b>
            <span>{x.start || ""}</span>
          </span>
        </span>
      ) : (
        <span className="vz-pt-thumb vz-pt-art">
          <span className="win">
            <i />
            <i />
            <i />
          </span>
          <ThingFace kind="page" of={x} className="vz-pt-empty" />
        </span>
      )}
      <span className="pg-tile-b">
        <span className="ls-t">
          <ThingFace kind={x.kind === "note" ? "note" : "page"} of={x} className="pg-ico" />
          <b>{title}</b>
        </span>
        <span className="ls-sub">
          {[`@${x.by}'s`, sharedSays(x) || (x.kind === "page" ? x.start : "")].filter(Boolean).join(" · ")}
        </span>
        <span className="pg-tile-f">
          {x.here ? <TypeWord type={type} /> : null}
          <span className="ls-avs">
            <span className="avs">
              <PersonAvatar who={x.by} size="av--xs" />
            </span>
          </span>
          <time>{ago(sharedAt(x))}</time>
        </span>
      </span>
    </a>
  );
}

// A doc's threads (the ones its comments talk to) that wait on you, and the ones working.
export const noteAsks = (n: NoteRow, questions: Question[]) => (n.threads || []).filter((id) => questions.some((q) => q.post === id && !q.answered && !(q.asked && q.asked < n.created)));
const noteWorking = (n: NoteRow): Thread[] => (n.threads || []).map((id) => knownRow(id)).filter((s) => s && (s.effective === "working" || s.busy));

// A doc, as the sheet it is: how it starts, and who wrote it last.
export function DocTile({ n }: { n: NoteRow }) {
  useApp((s) => s.rows);
  const me = useApp((s) => s.me?.username);
  const questions = useApp((s) => s.data?.questions) || [];
  const by = n.last?.by || n.by || ({} as NoteRow["by"]);
  const asks = n.archived ? [] : noteAsks(n, questions);
  const working = n.archived ? [] : noteWorking(n);
  const parent = noteById(n.parent);
  return (
    <a className={`pg-tile${n.archived ? " is-off" : ""}`} href={`#/notes/${encodeURIComponent(n.id)}`} title={`v${n.version}, ${when(n.updated)}, by ${by.user ? (by.user === me ? "you" : `@${by.user}`) : agentOf(by.agent).name}`}>
      <span className="vz-pt-thumb at-doc">
        <span className="at-sheet">
          <b>{n.title}</b>
          <span>{n.start || "Empty"}</span>
        </span>
      </span>
      <span className="pg-tile-b">
        <span className="ls-t">
          <ThingFace kind="note" of={n} className="pg-ico" />
          <b>{n.title}</b>
        </span>
        <span className="ls-sub">
          {n.mine === false ? `@${n.owner_name}'s · ` : ""}
          {parent ? `In ${parent.title} · ` : ""}
          {plural(n.words || 0, "word")}
          {n.comments ? ` · ${plural(n.comments, "open comment")}` : ""}
        </span>
        <span className="pg-tile-f">
          <TypeWord type="doc" />
          {asks.length ? (
            <span className="st-pill st-pill--needs">
              <span className="st-who">{threadLabelled(threadRow(asks[0])) || "An agent"} asks</span>
            </span>
          ) : working.length ? (
            <span className="st-pill" style={hueVars(working[0].agent)}>
              <Avatar agent={working[0].agent} size="av--xs" />
              <span className="st-who">{threadName(working[0])}</span>
              <i className="pulse" />
            </span>
          ) : null}
          {n.mine === false ? (
            <span className="ls-avs">
              <span className="avs">{by.user ? <PersonAvatar who={by.user} size="av--xs" /> : <Avatar agent={by.agent} size="av--xs" />}</span>
            </span>
          ) : (
            <SeenBy x={n} people={(n.people || []).map((x) => x.user)} />
          )}
          <time>{ago(n.updated)}</time>
        </span>
      </span>
    </a>
  );
}
