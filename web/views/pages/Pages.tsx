/* ---------- every page ---------- */

// #/pages, #/dashboards and #/artifacts (app.ts renderPages): Pages and Groups are one list each, as People and Notes
// are, beside the sidebar as Notes is: a head with what they are and the button that makes one, then a card with its
// filters and a tile each, the latest first. Dashboards and artifacts are lists of their own, under their own rows;
// Pages lists the rest.
import { useEffect } from "react";
import { ago, pageStyle } from "../../lib/format.ts";
import { setDraft, useDraft } from "../../lib/hooks.ts";
import { connectorsHref, pageHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Avatar, ThingFace } from "../../components/Avatar.tsx";
import { Composer } from "../../components/Composer.tsx";
import { Icon } from "../../components/Icon.tsx";
import { dashFace, loadDash } from "../../components/pages/dash.tsx";
import { PageAvatars } from "../../components/pages/head.tsx";
import { byName, inPageFilter, PAGE_FILTERS, pageLive, pageLiveText, pageWaits, routineFailing, when } from "../../components/pages/pages.ts";
import type { PageRec } from "../../components/pages/pages.ts";
import { getPageUi, setPageUi, usePageUi } from "../../components/pages/state.ts";
import { Shell } from "../../components/Shell.tsx";
import { PageThumb } from "../../components/visual/PageThumb.tsx";
import { PageCorner } from "../../components/Visibility.tsx";
import { fileSize, artifactSize, uploadArtifact } from "../../components/pages/artifact.tsx";
import { plural } from "../../lib/format.ts";
import { hueVars } from "../../lib/format.ts";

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
          {live[0].label}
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
          {bad.name} fails
        </span>
      ) : null}
    </>
  );
}

// An artifact's thumbnail: not a picture of it (that needs a browser), but a window with its emoji, and its files.
function ArtifactThumb({ p }: { p: PageRec }) {
  const n = Object.keys(p.files || {}).length;
  return (
    <span className="vz-pt-thumb vz-pt-art">
      <span className="win">
        <i />
        <i />
        <i />
      </span>
      <ThingFace kind="page" of={p} className="vz-pt-empty" />
      <small>
        {plural(n, "file")}, {fileSize(artifactSize(p))}
      </small>
    </span>
  );
}

// A page in Pages, as a thumbnail drawn from its first widgets, what changed lately
// lit, then its title and what it is, who keeps it, and when it last changed.
function PageTile({ p }: { p: PageRec }) {
  const sub = p.about || (p.last?.summary ? `v${p.version}: ${p.last.summary}` : "");
  const fresh = Date.now() - Date.parse(p.moved || p.updated || "0") < 86400e3;
  const changed = new Set<string>(fresh ? (p.last?.changes || []).map((c) => c.id).filter(Boolean) : []);
  const tip = `v${p.version}, ${when(p.updated)}, by ${byName(p, p.last?.by)}${p.last?.summary ? `: ${p.last.summary}` : ""}`;
  return (
    <a className={`pg-tile${p.archived ? " is-off" : ""}`} href={pageHref(p)} style={pageStyle(p)} title={tip}>
      {p.kind === "artifact" ? <ArtifactThumb p={p} /> : <PageThumb p={p} changed={changed} />}
      <PageCorner page={p} cls=" vis-corner--float" />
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
          <PageNow p={p} />
          {changed.size ? <span className="st-pill">{changed.size} changed</span> : null}
          <span className="ls-avs">
            <PageAvatars p={p} />
          </span>
          <time>{ago(p.updated)}</time>
        </span>
      </span>
    </a>
  );
}

// Which list it is, by its route: the kind of page it lists ("" for pages of widgets), and its head.
const LISTS = {
  pages: { kind: "", what: ["Pages", "Explorations, plans and drafts your agents keep up to date", "New page"] },
  dashboards: { kind: "dashboard", what: ["Dashboards", "Panels that ask Datadog and your other sources, for the range you pick", "New dashboard"] },
  artifacts: { kind: "artifact", what: ["Artifacts", "HTML of their own, from your agents or uploaded by you, each in a frame with no network", "New artifact"] },
} as const;

export function Pages() {
  const r = useRoute();
  const which = r.name === "dashboards" || r.name === "artifacts" ? r.name : "pages";
  const { kind, what } = LISTS[which];
  const dash = kind === "dashboard";
  const art = kind === "artifact";
  const data = useApp((s) => s.data);
  const answers = usePageUi((s) => s.dash);
  const picked = usePageUi((s) => s.pagesFilter);
  const making = usePageUi((s) => (dash ? s.dashNew : art ? s.artNew : s.pageNew));
  const key = dash ? "dash:new" : art ? "art:new" : "page:new";
  const [draft] = useDraft(key);
  const all = ((data?.pages || []) as unknown as PageRec[]).filter((p) => (p.kind || "") === kind);
  const at = (p: PageRec) => String(p.updated || "");
  // Making one: the composer, opened by New page, or always when there are none yet or it has a draft.
  const open = making || !all.length || !!draft;
  // An artifact by hand: an HTML file, or a folder with its index.html (components/pages/artifact.tsx).
  const upload = !art ? null : (
    <>
      <button className="btn btn--line" type="button" title="Upload an HTML file as an artifact: a page of its own, private until you share it" onClick={() => uploadArtifact(false)}>
        <Icon name="share" />
        Upload
      </button>
      <button className="icon-btn" type="button" aria-label="Upload a folder" title="Upload a folder with its index.html, and the files it loads, as an artifact" onClick={() => uploadArtifact(true)}>
        <Icon name="folder" />
      </button>
    </>
  );
  // A filter with none left (its pill is gone) shows them all.
  const f = PAGE_FILTERS.some(([k]) => k === picked) && all.some((p) => inPageFilter(p, picked)) ? picked : "all";
  const list = all.filter((p) => inPageFilter(p, f)).sort((a, b) => at(b).localeCompare(at(a)));
  // Dashboards keep no numbers in their versions: a tile draws the last answers agentbook-server kept for its own
  // view (`face`); the first ones with none yet ask for theirs.
  useEffect(() => {
    if (dash) for (const p of list.slice(0, 12)) if (!getPageUi().dash[p.id] && !p.archived && !Object.keys(p.face || {}).length) loadDash(p);
  });
  // New page opens the composer, focused; Cancel folds it and drops what was typed.
  const toggle = (on: boolean) => {
    setPageUi(dash ? { dashNew: on } : art ? { artNew: on } : { pageNew: on });
    if (!on) setDraft(key, "");
    else setTimeout(() => document.querySelector<HTMLElement>(".ls-page .compose ab-box")?.focus(), 30);
  };
  const shownFilters = PAGE_FILTERS.filter(([k]) => k === "all" || all.some((p) => inPageFilter(p, k)));
  const none = dash ? (
    <>
      <b>No dashboards yet</b>
      <p>
        Ask an agent above for one. It finds what your connectors can answer
        {(data?.connectors || []).length ? (
          ""
        ) : (
          <>
            {" "}
            (<a href={connectorsHref()}>add Datadog</a> first)
          </>
        )}
        , writes a query for each panel, runs each one, and saves it once they all draw. Its numbers are asked for whenever someone looks, never kept as versions.
      </p>
    </>
  ) : art ? (
    <>
      <b>No artifacts yet</b>
      <p>Ask an agent above for one: an explainer, a tool, a game, a report to share. It writes the HTML, looks at it in a browser, and every change it makes is a version you can go back to.</p>
      <p>Or keep HTML of your own: {upload}</p>
    </>
  ) : (
    <>
      <b>No pages yet</b>
      <p>Ask an agent above for one: an exploration it keeps up to date, a plan, a draft. It makes the page, and every change it makes is a version you can go back to.</p>
    </>
  );
  return (
    <Shell className="shell ls-shell" mainClass="ls-page">
      <div className="page-head people-head">
        <h1 className="page-h">{what[0]}</h1>
        <span className="page-sub">{what[1]}</span>
        {all.length ? (
          <div className="row-acts">
            {upload}
            {open ? (
              <button className="btn btn--line" type="button" onClick={() => toggle(false)}>
                Cancel
              </button>
            ) : (
              <button className="btn btn--dark" type="button" onClick={() => toggle(true)}>
                <Icon name="plus" />
                {what[2]}
              </button>
            )}
          </div>
        ) : null}
      </div>
      {open ? <Composer page="new" dash={dash} art={art} /> : null}
      <section className="card ls">
        {shownFilters.length > 1 ? (
          <div className="nl-pills ls-pills">
            {shownFilters.map(([k, l]) => (
              <button key={k} type="button" className={f === k ? "is-on" : ""} onClick={() => setPageUi({ pagesFilter: k })}>
                {l}
                <span className="n">{all.filter((p) => inPageFilter(p, k)).length}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="ls-list pg-grid">
          {list.length ? list.map((p) => <PageTile key={p.id} p={dash ? dashFace(p, answers[p.id]) : p} />) : <div className="ls-empty">{f === "all" ? none : <p>None here.</p>}</div>}
        </div>
      </section>
    </Shell>
  );
}
