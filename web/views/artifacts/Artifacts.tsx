// Artifacts (#/artifacts): everything kept here, in one list: docs, dashboards, pages, canvases, slides, Sheets,
// whiteboards and design systems (lib/artifacts.ts). Its type pills narrow it to one type, Show to yours, what waits on you, archived and the rest,
// and its box to what you type; the type and Show are in the address (?type=doc&show=archived), so a link or Back keeps
// them. New makes one of a type: a doc or a Sheet by its title, the others by asking an agent. Import takes a file of yours, as
// dropping one does.
// #/pages, #/dashboards and #/notes, its lists from before, open it at their type.
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { setCompose } from "../../components/bar/compose.ts";
import { FromChatGPT } from "../../components/artifacts/FromChatGPT.tsx";
import { RelicPreview } from "../../components/artifacts/RelicPreview.tsx";
import { DocTile, noteAsks, PageTile, SharedTile } from "../../components/artifacts/tiles.tsx";
import { Composer } from "../../components/Composer.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Menu } from "../../components/Menu.tsx";
import { noteMake } from "../../components/notes/store.ts";
import { dropArtifact, makeBoard, makeSheet, pickArtifact, uploadArtifact, type ArtifactUpload } from "../../components/pages/artifact.tsx";
import { dashFace, loadDash } from "../../components/pages/dash.tsx";
import { hasQueries, pageWaits } from "../../components/pages/pages.ts";
import type { PageRec } from "../../components/pages/pages.ts";
import { getPageUi, setPageUi, usePageUi } from "../../components/pages/state.ts";
import { SharedAsks } from "../../components/people/SharedAsk.tsx";
import { sharedAsks } from "../../lib/shared.ts";
import { Shell } from "../../components/Shell.tsx";
import { post } from "../../lib/api.ts";
import { ART_TYPES, artifactsHref, artMatches, artRows, artType, inShow, SHOWS } from "../../lib/artifacts.ts";
import type { ArtRow, ArtType } from "../../lib/artifacts.ts";
import { setDraft, useDraft } from "../../lib/hooks.ts";
import { go, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";

// What an agent makes, from the composer, and its draft's key there.
const ASKED: Partial<Record<ArtType | "take", string>> = { dashboard: "dash:new", page: "art:new", canvas: "canvas:new", slides: "slides:new", "design system": "design:new", "3D model": "model:new", take: "take:new" };
// A list this long gets a box to find one by its words.
const FIND_FROM = 8;

export function Artifacts() {
  const r = useRoute();
  const data = useApp((s) => s.data);
  useApp((s) => s.rows);
  const type = (artType(r.type)?.key || "") as ArtType | "";
  const answers = usePageUi((s) => s.dash);
  const making = usePageUi((s) => s.making);
  const [q, setQ] = useState("");
  const [gpt, setGpt] = useState(false);
  const [preview, setPreview] = useState<ArtifactUpload | null>(null);
  const questions = data?.questions || [];
  const waits = (x: ArtRow) => (x.shared ? false : x.note ? noteAsks(x.note, questions).length > 0 : pageWaits(x.page as unknown as PageRec) > 0);
  const all = artRows(data);
  const asks = sharedAsks(data, "artifacts");
  const shows = SHOWS.filter(([k]) => k === "all" || all.some((x) => (!type || x.type === type) && inShow(x, k, waits)));
  // A narrowing with nothing left in it (its last one was archived, say) shows them all.
  const show = shows.some(([k]) => k === r.show) ? r.show : "all";
  // What others shared with you has a button of its own; the rest are in Show.
  const theirs = shows.some(([k]) => k === "shared");
  const menu = shows.filter(([k]) => k !== "shared");
  const picked = show === "shared" ? "all" : show;
  const shown = all.filter((x) => inShow(x, show, waits));
  const typed = type ? shown.filter((x) => x.type === type) : shown;
  const list = q.trim() ? typed.filter((x) => artMatches(x, q)) : typed;
  const here = all.filter((x) => !type || x.type === type);

  // Making one: opened by New, or there while its type has none yet or a draft is waiting in its composer.
  const key = ASKED[type as ArtType] || "";
  const [draft] = useDraft(key || "dash:new");
  const open: ArtType | "take" | "" = making || (type && (!here.length || (key && draft)) ? type : "");
  const start = (t: ArtType | "take") => {
    setPageUi({ making: t });
    setTimeout(() => document.querySelector<HTMLElement>(isTitled(t) ? ".at-doc-new input" : ".ls-page .compose ab-box")?.focus(), 30);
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
  // A file dropped anywhere here comes in, but for one dropped on a box that takes files itself.
  useEffect(() => {
    const over = (e: DragEvent) => !e.defaultPrevented && e.dataTransfer?.types.includes("Files") && e.preventDefault();
    const drop = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files || [])];
      if (e.defaultPrevented || !files.length) return;
      e.preventDefault();
      if (!preview) dropArtifact(files);
    };
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("drop", drop);
    };
  }, [preview]);

  // The pictures on the cards that have none yet, or an older one: each comes on its own as it's taken.
  useEffect(() => void post("/api/pages/shots", {}, { quiet: true }), []);
  // Only query panels need a live answer when the server has no preview yet.
  useEffect(() => {
    for (const x of list.filter((x) => x.page && hasQueries(x.page)).slice(0, 12)) {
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
        <div className="row-acts">
          <Menu className="at-menu" label="Import" button={<span className="btn btn--line"><Icon name="inbox" />Import</span>}>
            {(close) => (
              <>
                <button className="fb-row" type="button" role="menuitem" data-import="link" onClick={() => (close(), start("take"))}>
                  <Icon name="link" />
                  <span className="fb-nm">From Claude</span>
                </button>
                <button className="fb-row" type="button" role="menuitem" data-import="chatgpt" onClick={() => (close(), setGpt(true))}>
                  <Icon name="inbox" />
                  <span className="fb-nm">From ChatGPT</span>
                </button>
                <button className="fb-row" type="button" role="menuitem" data-import="file" onClick={() => (close(), uploadArtifact(false))}>
                  <Icon name="code" />
                  <span className="fb-nm">Excel, PowerPoint, .glb, .relic, .zip, HTML</span>
                </button>
                <button className="fb-row" type="button" role="menuitem" onClick={() => (close(), uploadArtifact(true))}>
                  <Icon name="folder" />
                  <span className="fb-nm">Folder</span>
                </button>
                <button className="fb-row" type="button" role="menuitem" data-import="preview" onClick={() => (close(), pickArtifact(setPreview, false, ".relic"))}>
                  <Icon name="eye" />
                  <span className="fb-nm">Preview .relic</span>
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
                    <span className="fb-nm">{x.one}</span>
                  </button>
                ))
              }
            </Menu>
          )}
        </div>
      </div>
      {preview ? <RelicPreview upload={preview} onClose={() => setPreview(null)} /> : null}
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
      {isTitled(open) ? <Titled key={open} type={open} /> : open ? <Composer key={open} page="new" dash={open === "dashboard"} art={open === "page"} canvas={open === "canvas"} slides={open === "slides"} design={open === "design system"} model3d={open === "3D model"} take={open === "take"} /> : null}
      <SharedAsks list={asks} />
      <section className="card ls" hidden={!all.length && !!asks.length}>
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
            {theirs ? (
              <button type="button" className={`at-show-b at-theirs${show === "shared" ? " is-on" : ""}`} aria-pressed={show === "shared"} data-theirs="" onClick={() => go(artifactsHref(type, show === "shared" ? "" : "shared"))}>
                <Icon name="agents" />
                Shared with you
                <span className="n">{here.filter((x) => inShow(x, "shared", waits)).length}</span>
              </button>
            ) : null}
            {menu.length > 1 ? (
              <Menu
                className="at-menu at-show"
                label="Show"
                button={
                  <span className={`at-show-b${picked === "all" ? "" : " is-on"}`}>
                    <Icon name="funnel" />
                    {picked === "all" ? "Show" : menu.find(([k]) => k === picked)[1]}
                    <Icon name="down" />
                  </span>
                }
              >
                {(close) =>
                  menu.map(([k, l]) => (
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
              if (x.shared) return <SharedTile key={x.key} x={x.shared} type={x.type} href={x.href} />;
              if (x.note) return <DocTile key={x.key} n={x.note} />;
              const p = x.page as unknown as PageRec;
              return <PageTile key={x.key} type={x.type} p={hasQueries(p) ? dashFace(p, answers[p.id]) : p} />;
            })
          ) : (
            <div className="ls-empty">
              <p>{q.trim() ? `No match for “${q.trim()}”.` : `No ${t ? t.many.toLowerCase() : "artifacts"} ${here.length ? "here" : "yet"}.`}</p>
            </div>
          )}
        </div>
      </section>
    </Shell>
  );
}

// The ones you make yourself, by a title and Enter: the new one opens.
const TITLED = { doc: noteMake, sheet: makeSheet, whiteboard: makeBoard };
const isTitled = (t: string): t is keyof typeof TITLED => Object.hasOwn(TITLED, t);
function Titled({ type }: { type: keyof typeof TITLED }) {
  const [title, setTitle] = useState("");
  const make = (e: FormEvent) => {
    e.preventDefault();
    void TITLED[type](title.trim());
  };
  return (
    <form className="card at-doc-new" onSubmit={make}>
      <Icon name={artType(type)!.ico} />
      <input type="text" name="title" placeholder="Title" aria-label="Title" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
      <button className="btn btn--dark btn--sm" type="submit">
        Create
      </button>
    </form>
  );
}
