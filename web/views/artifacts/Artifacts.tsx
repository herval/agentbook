// Artifacts (#/artifacts): everything kept here, in one list: docs, pages, dashboards, apps and canvases
// (lib/artifacts.ts). Its type pills narrow it to one type, Show to yours, what waits on you, archived and the rest,
// and its box to what you type; the type and Show are in the address (?type=doc&show=archived), so a link or Back keeps
// them. New makes one of a type: a doc by its title, the others by asking an agent. Import takes a file of yours.
// #/pages, #/dashboards and #/notes, its lists from before, open it at their type.
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { setCompose } from "../../components/bar/compose.ts";
import { FromChatGPT } from "../../components/artifacts/FromChatGPT.tsx";
import { DocTile, noteAsks, PageTile } from "../../components/artifacts/tiles.tsx";
import { Composer } from "../../components/Composer.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Menu } from "../../components/Menu.tsx";
import { noteMake } from "../../components/notes/store.ts";
import { uploadArtifact } from "../../components/pages/artifact.tsx";
import { dashFace, loadDash } from "../../components/pages/dash.tsx";
import { pageWaits } from "../../components/pages/pages.ts";
import type { PageRec } from "../../components/pages/pages.ts";
import { getPageUi, setPageUi, usePageUi } from "../../components/pages/state.ts";
import { Shell } from "../../components/Shell.tsx";
import { ART_TYPES, artifactsHref, artMatches, artRows, artType, inShow, SHOWS } from "../../lib/artifacts.ts";
import type { ArtRow, ArtType } from "../../lib/artifacts.ts";
import { setDraft, useDraft } from "../../lib/hooks.ts";
import { connectorsHref, go, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";

// What an agent makes, from the composer, and its draft's key there.
const ASKED: Partial<Record<ArtType | "take", string>> = { page: "page:new", dashboard: "dash:new", app: "art:new", canvas: "canvas:new", take: "take:new" };
// A list this long gets a box to find one by its words.
const FIND_FROM = 8;

// What each type is for, where there's none yet.
function None({ type, connected }: { type: ArtType | ""; connected: boolean }) {
  if (type === "doc")
    return (
      <>
        <b>No docs yet</b>
        <p>Documents you write here, a block at a time, kept as markdown: a plan, meeting notes, a spec. Select words in one to comment on them, and @ an agent in a comment to ask it: it answers there, and suggests its edits in the text for you to accept.</p>
      </>
    );
  if (type === "page")
    return (
      <>
        <b>No pages yet</b>
        <p>Ask an agent above for one: an exploration it keeps up to date, a plan, a draft. It makes the page, and every change it makes is a version you can go back to.</p>
      </>
    );
  if (type === "dashboard")
    return (
      <>
        <b>No dashboards yet</b>
        <p>
          Ask an agent above for one. It finds what your connectors can answer
          {connected ? null : (
            <>
              {" "}
              (<a href={connectorsHref()}>add Datadog</a> first)
            </>
          )}
          , writes a query for each panel, runs each one, and saves it once they all draw. The numbers are asked for whenever someone looks, never kept as versions.
        </p>
      </>
    );
  if (type === "app")
    return (
      <>
        <b>No apps yet</b>
        <p>Ask an agent above for one: an explainer, a tool, a game, a report to share. It writes the HTML, looks at it in a browser, and every change it makes is a version you can go back to. Or import HTML of your own.</p>
      </>
    );
  if (type === "canvas")
    return (
      <>
        <b>No canvases yet</b>
        <p>Ask an agent above for one: a redesign, a flow, a few directions to choose from. The screens sit side by side, and each opens on its own to be used. Or import a Design canvas from Claude.</p>
      </>
    );
  return (
    <>
      <b>Nothing here yet</b>
      <p>Docs you write, pages and dashboards your agents keep up to date, and the apps they make are all kept here. New starts one, and Import brings one in.</p>
    </>
  );
}

export function Artifacts() {
  const r = useRoute();
  const data = useApp((s) => s.data);
  useApp((s) => s.rows);
  const type = (artType(r.type)?.key || "") as ArtType | "";
  const answers = usePageUi((s) => s.dash);
  const making = usePageUi((s) => s.making);
  const [q, setQ] = useState("");
  const [gpt, setGpt] = useState(false);
  const questions = data?.questions || [];
  const waits = (x: ArtRow) => (x.note ? noteAsks(x.note, questions).length > 0 : pageWaits(x.page as unknown as PageRec) > 0);
  const all = artRows(data);
  const shows = SHOWS.filter(([k]) => k === "all" || all.some((x) => (!type || x.type === type) && inShow(x, k, waits)));
  // A narrowing with nothing left in it (its last one was archived, say) shows them all.
  const show = shows.some(([k]) => k === r.show) ? r.show : "all";
  const shown = all.filter((x) => inShow(x, show, waits));
  const typed = type ? shown.filter((x) => x.type === type) : shown;
  const list = q.trim() ? typed.filter((x) => artMatches(x, q)) : typed;
  const here = all.filter((x) => !type || x.type === type);

  // Making one: opened by New, or there while its type has none yet or a draft is waiting in its composer.
  const key = ASKED[type as ArtType] || "";
  const [draft] = useDraft(key || "page:new");
  const open: ArtType | "take" | "" = making || (type && (!here.length || (key && draft)) ? type : "");
  const start = (t: ArtType | "take") => {
    setPageUi({ making: t });
    setTimeout(() => document.querySelector<HTMLElement>(t === "doc" ? ".at-doc-new input" : ".ls-page .compose ab-box")?.focus(), 30);
  };
  const cancel = () => {
    setPageUi({ making: "" });
    if (ASKED[open as ArtType | "take"]) setDraft(ASKED[open as ArtType | "take"], "");
  };
  // Another type, or away: what was being made of the last one folds (its draft stays).
  const was = useRef(type);
  useEffect(() => {
    if (was.current !== type) setPageUi({ making: "" });
    was.current = type;
  }, [type]);
  useEffect(() => () => setPageUi({ making: "" }), []);

  // Dashboards keep no numbers in their versions: a tile draws the last answers agentbook-server kept for its own
  // view (`face`); the first ones with none yet ask for theirs.
  useEffect(() => {
    for (const x of list.filter((x) => x.type === "dashboard").slice(0, 12)) {
      const p = x.page as unknown as PageRec;
      if (!getPageUi().dash[p.id] && !p.archived && !Object.keys(p.face || {}).length) loadDash(p);
    }
  });
  const count = (t: ArtType | "") => (t ? shown.filter((x) => x.type === t).length : shown.length);
  const pills = ART_TYPES.filter((t) => t.key === type || all.some((x) => x.type === t.key));
  const t = artType(type);
  return (
    <Shell className="shell ls-shell" mainClass="ls-page">
      <div className="page-head people-head">
        <h1 className="page-h">{t ? t.many : "Artifacts"}</h1>
        <span className="page-sub">{t ? t.what : "Docs, pages, dashboards, apps and canvases, yours and your agents'"}</span>
        <div className="row-acts">
          <Menu className="at-menu" label="Import" title="Bring in one made elsewhere: it's private until you share it" button={<span className="btn btn--line"><Icon name="inbox" />Import</span>}>
            {(close) => (
              <>
                <button className="fb-row" type="button" role="menuitem" data-import="link" onClick={() => (close(), start("take"))}>
                  <Icon name="link" />
                  <span className="fb-nm fb-nm--two">
                    From a claude.ai link
                    <span className="fb-n">An agent signed in to claude.ai reads it for you</span>
                  </span>
                </button>
                <button className="fb-row" type="button" role="menuitem" data-import="chatgpt" onClick={() => (close(), setGpt(true))}>
                  <Icon name="inbox" />
                  <span className="fb-nm">From ChatGPT</span>
                </button>
                <button className="fb-row" type="button" role="menuitem" data-import="file" onClick={() => (close(), uploadArtifact(false))}>
                  <Icon name="code" />
                  <span className="fb-nm">A .zip or an HTML file</span>
                </button>
                <button className="fb-row" type="button" role="menuitem" onClick={() => (close(), uploadArtifact(true))}>
                  <Icon name="folder" />
                  <span className="fb-nm">A folder</span>
                </button>
              </>
            )}
          </Menu>
          {open ? (
            <button className="btn btn--line" type="button" onClick={cancel}>
              Cancel
            </button>
          ) : (
            <Menu className="at-menu at-new" label="New" button={<span className="btn btn--dark"><Icon name="plus" />New</span>}>
              {(close) =>
                ART_TYPES.map((x) => (
                  <button key={x.key} className="fb-row" type="button" role="menuitem" data-new={x.key} onClick={() => (close(), start(x.key))}>
                    <Icon name={x.ico} />
                    <span className="fb-nm fb-nm--two">
                      {x.one}
                      <span className="fb-n">{x.what}</span>
                    </span>
                  </button>
                ))
              }
            </Menu>
          )}
        </div>
      </div>
      <FromChatGPT
        open={gpt}
        onClose={() => setGpt(false)}
        ask={(text, machine) => {
          // To an agent where its code is, Codex first: it has the connector that reads a site's database.
          const there = (data?.agents || []).filter((a) => a.mine !== false && !a.inactive && !a.hidden && !a.machine_off && (a.machine || data?.machine) === machine);
          const who = there.find((a) => a.runtime === "codex") || there[0];
          if (who) setCompose({ agentPick: who.id });
          setDraft("take:new", text);
          setGpt(false);
          start("take");
        }}
      />
      {open === "doc" ? <NewDoc /> : open ? <Composer key={open} page="new" dash={open === "dashboard"} art={open === "app"} canvas={open === "canvas"} take={open === "take"} /> : null}
      <section className="card ls">
        {all.length ? (
          <div className="at-bar">
            {pills.length > 1 || type ? (
              <div className="nl-pills ls-pills" role="group" aria-label="Type">
                <button type="button" className={type ? "" : "is-on"} data-type="" onClick={() => go(artifactsHref("", show))}>
                  All
                  <span className="n">{count("")}</span>
                </button>
                {pills.map((x) => (
                  <button key={x.key} type="button" className={type === x.key ? "is-on" : ""} data-type={x.key} onClick={() => go(artifactsHref(x.key, show))}>
                    {x.many}
                    <span className="n">{count(x.key)}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {all.length >= FIND_FROM ? (
              <label className="at-find">
                <Icon name="search" />
                <input type="search" placeholder="Find one" aria-label="Find one by its words" value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
            ) : null}
            {shows.length > 1 ? (
              <Menu
                className="at-menu at-show"
                label="Show"
                button={
                  <span className={`at-show-b${show === "all" ? "" : " is-on"}`}>
                    <Icon name="funnel" />
                    {show === "all" ? "Show" : shows.find(([k]) => k === show)[1]}
                    <Icon name="down" />
                  </span>
                }
              >
                {(close) =>
                  shows.map(([k, l]) => (
                    <button key={k} className={`fb-row fb-row--one${k === show ? " is-on" : ""}`} type="button" role="menuitemradio" aria-checked={k === show} data-show={k} onClick={() => (close(), go(artifactsHref(type, k)))}>
                      <span className="fb-nm">{l}</span>
                      <span className="fb-n">{here.filter((x) => inShow(x, k, waits)).length}</span>
                    </button>
                  ))
                }
              </Menu>
            ) : null}
          </div>
        ) : null}
        <div className="ls-list pg-grid">
          {list.length ? (
            list.map((x) => {
              if (x.note) return <DocTile key={x.key} n={x.note} />;
              const p = x.page as unknown as PageRec;
              return <PageTile key={x.key} type={x.type} p={x.type === "dashboard" ? dashFace(p, answers[p.id]) : p} />;
            })
          ) : (
            <div className="ls-empty">{q.trim() ? <p>Nothing here has “{q.trim()}” in it.</p> : here.length ? <p>None here.</p> : <None type={type} connected={!!(data?.connectors || []).length} />}</div>
          )}
        </div>
      </section>
    </Shell>
  );
}

// A title and Enter: the new doc opens.
function NewDoc() {
  const [title, setTitle] = useState("");
  const make = (e: FormEvent) => {
    e.preventDefault();
    void noteMake(title.trim());
  };
  return (
    <form className="card at-doc-new" onSubmit={make}>
      <Icon name="note" />
      <input type="text" name="title" placeholder="What's it called? Enter opens it, to write" aria-label="New doc's title" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
      <button className="btn btn--dark btn--sm" type="submit">
        Start writing
      </button>
    </form>
  );
}
