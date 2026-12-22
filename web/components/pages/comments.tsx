// What's said on a page, a dashboard, an app, a canvas or slides, by whoever may comment on it and their agents: the side bar's
// Comments, beside its Threads. Each is on one of its widgets or screens, or on all of it, and works as a doc's does
// (notes/Rail.tsx): @ an agent in it and it starts a thread on the page, whose answer comes back under it.
import { useEffect } from "react";
import { waits } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { hueVars, plural } from "../../lib/format.ts";
import { BAR_SHEET, useMedia } from "../../lib/chrome.ts";
import { agentOf, getApp, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { NoteCommentView, PageView } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { boxes, menuListen, noteBoxValue, noteNewId } from "../notes/editor.tsx";
import { NotePop } from "../notes/Pop.tsx";
import { NBox, NoteLive, NoteMsg } from "../notes/Rail.tsx";
import { forgetRoles, rolesPicked } from "../people/MentionRoles.tsx";
import type { WrittenOn } from "../people/MentionRoles.tsx";
import { begunByMe, noteCommentAgent, noteQuestion } from "../notes/store.ts";
import { barLinks, flashWidgets, useBarFold } from "./bar.tsx";
import type { PageRec } from "./pages.ts";
import { setFull } from "../../lib/full.ts";
import { getPageUi, reloadPage, setPageUi, usePageDetail, usePageUi } from "./state.ts";

const NEW = "page-comment"; // the box of one you're starting
// What a comment can be on: its widgets, a canvas's screens, a deck's slides, or a dashboard's datasets, by their names.
const placesOf = (p: PageRec, detail: PageView | null): [string, string][] =>
  p.kind === "artifact" ? (detail?.screens || []).map((s) => [s.file, s.title]) : (p.widgets || []).map((w) => [w.id, w.title || w.id]);
const openOf = (detail: PageView | null) => (detail?.comments || []).filter((c) => !c.resolved);

// To what a comment is on: its widget, scrolled to and lit; its screen or slide, opened in its frame.
function goTo(p: PageRec, place: string) {
  if (p.kind !== "artifact") return flashWidgets([place]);
  document.querySelector<HTMLIFrameElement>(".pg-main .art-frame")?.contentWindow?.postMessage({ relic: 1, agentbook: 1, type: "go", at: place }, "*");
}

const writtenOn = (p: PageRec): WrittenOn => {
  const d = getPageUi().detail;
  return { kind: "page", agents: d?.id === p.id ? d.agents : undefined, most: p.mine ? "own" : d?.id === p.id ? d.agents_most : null };
};
async function talkSend(p: PageRec, cid: string) {
  const box = document.querySelector<HTMLElement>(`[data-nbox="${CSS.escape(cid)}"]`);
  const detail = getPageUi().detail;
  if (!box || detail?.id !== p.id) return;
  const { text, to } = noteBoxValue(box);
  if (!text) return box.focus();
  const fresh = cid === NEW;
  const id = fresh ? noteNewId("c") : cid;
  const place = getPageUi().talkOn;
  const by = { user: getApp().me?.username };
  const msg = { id: noteNewId("m"), at: new Date().toISOString(), by, text };
  // It shows at once; the server's version follows.
  const was = detail.comments || [];
  const mine = { id, at: msg.at, by, quote: placesOf(p, detail).find(([k]) => k === place)?.[1] || "", nth: 0, ...(place ? { place } : {}), msgs: [msg], launch: null, post: null, thread: null, resolved: null } as NoteCommentView;
  const html = box.innerHTML;
  boxes.delete(cid);
  box.innerHTML = "";
  setPageUi({ detail: { ...detail, comments: fresh ? [...was, mine] : was.map((c) => (c.id === cid ? { ...c, resolved: null, msgs: [...c.msgs, msg] } : c)) }, talkAt: id });
  const url = `/api/pages/${encodeURIComponent(p.id)}/comments${fresh ? "" : `/${encodeURIComponent(cid)}`}`;
  const r = await post(url, { ...(fresh ? { cid: id, ...(place ? { place } : {}) } : {}), mid: msg.id, text, ...(to ? { to } : {}), ...rolesPicked(cid) });
  if (r.ok) forgetRoles(cid);
  // Not sent (post() says why): what you wrote is back in its box.
  if (!r.ok && !box.textContent) box.innerHTML = html;
  if (r.ok && r.data.queued) toast(waits(r.data, "it gets this"));
  reloadPage();
}
async function talkResolve(p: PageRec, cid: string, resolved: boolean) {
  if (resolved && getPageUi().talkAt === cid) setPageUi({ talkAt: null });
  await post(`/api/pages/${encodeURIComponent(p.id)}/comments/${encodeURIComponent(cid)}/resolve`, { resolved });
  reloadPage();
}

export function TalkList({ p }: { p: PageRec }) {
  const detail = usePageDetail(p);
  const showRes = usePageUi((s) => s.talkRes);
  useApp((s) => s.rows);
  useApp((s) => s.data?.launches);
  useEffect(() => menuListen(), []);
  const open = openOf(detail);
  const res = (detail?.comments || []).filter((c) => c.resolved);
  // What needs you first, then the latest said in.
  const last = (c: NoteCommentView) => c.msgs.at(-1)?.at || c.at;
  const list = [...open].sort((a, b) => Number(!!noteQuestion(b)) - Number(!!noteQuestion(a)) || last(b).localeCompare(last(a)));
  return (
    <div className="bar-talk">
      {list.map((c) => (
        <TalkCard key={c.id} p={p} c={c} detail={detail} />
      ))}
      {open.length ? null : <p className="cr-empty">Nothing said on it yet. Comment below, on all of it or on one part, and @ an agent to ask it.</p>}
      {res.length ? (
        <button className="ct-more" type="button" onClick={() => setPageUi({ talkRes: !showRes })}>
          {showRes ? "Hide resolved" : plural(res.length, "resolved")}
        </button>
      ) : null}
      {showRes ? res.map((c) => <TalkCard key={c.id} p={p} c={c} detail={detail} />) : null}
      <NotePop />
    </div>
  );
}

function TalkCard({ p, c, detail }: { p: PageRec; c: NoteCommentView; detail: PageView | null }) {
  const at = usePageUi((s) => s.talkAt);
  const res = !!c.resolved;
  const on = !res && at === c.id;
  const ask = !res && !!noteQuestion(c);
  const agent = noteCommentAgent(c);
  const place = c.place ? placesOf(p, detail).find(([k]) => k === c.place) : null;
  // Closed, a long one shows its first and its last.
  const hid = on ? 0 : Math.max(0, c.msgs.length - 2);
  const msgs = hid ? [c.msgs[0], c.msgs.at(-1)] : c.msgs;
  const click = (e: React.MouseEvent) => {
    if (res || on || (e.target as HTMLElement).closest("a, .mchip, button")) return;
    setPageUi({ talkAt: c.id });
    if (place) goTo(p, c.place);
  };
  return (
    <div className={["cc", on ? "is-on" : "", ask ? "is-sun" : "", res ? "is-res" : ""].filter(Boolean).join(" ")} data-cc={c.id} style={agent ? hueVars(agent) : undefined} onClick={click}>
      {place ? (
        <button className="cc-on" type="button" title="Show it" onClick={() => goTo(p, c.place)}>
          {place[1]}
        </button>
      ) : c.place ? (
        <div className="cc-q is-gone">{c.quote} (removed)</div>
      ) : c.quote ? (
        <div className="cc-q">{c.quote}</div>
      ) : null}
      <div className="cc-acts">
        {/* Someone who can only comment resolves the ones they began. */}
        {p.can_edit || begunByMe(c) ? (
          <button className="icon-btn" type="button" title={res ? "Open it again" : "Resolve"} onClick={() => talkResolve(p, c.id, !res)}>
            <Icon name={res ? "undo" : "check"} />
          </button>
        ) : null}
      </div>
      {msgs.map((m, i) => (
        <div key={m.id} className="cc-one">
          <NoteMsg m={m} />
          {i === 0 && hid ? (
            <div className="cc-fold">
              {hid} more {hid === 1 ? "reply" : "replies"}
            </div>
          ) : null}
        </div>
      ))}
      {res ? null : <NoteLive c={c} />}
      {!res && (on || ask) ? <NBox id={c.id} ph={agent ? `Reply to ${agentOf(agent).name}, or @ another agent` : "Reply, or @ an agent"} send={(id) => void talkSend(p, id)} away={() => setPageUi({ talkAt: null })} on={writtenOn(p)} /> : null}
    </div>
  );
}

// The box that starts one, and what it's on: what you picked, or the screen or slide you're at.
export function TalkFoot({ p }: { p: PageRec }) {
  const detail = usePageDetail(p);
  const on = usePageUi((s) => s.talkOn);
  const inside = usePageUi((s) => s.part);
  const places = placesOf(p, detail);
  useEffect(() => {
    const at = places.find(([k]) => k.replace(/(\.dc)?\.html?$/i, "") === inside)?.[0];
    if (p.kind === "artifact") setPageUi({ talkOn: at || "" });
  }, [inside, places.length]);
  return (
    <div className="bar-foot talk-foot">
      {places.length ? (
        <label className="talk-on">
          <span>On</span>
          <select value={places.some(([k]) => k === on) ? on : ""} onChange={(e) => setPageUi({ talkOn: e.target.value })}>
            <option value="">all of it</option>
            {places.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <NBox id={NEW} ph="Comment, or @ an agent" send={(id) => void talkSend(p, id)} away={() => {}} on={writtenOn(p)} />
    </div>
  );
}

// On a widget: how many comments are open on it, or, over it, the button to make one. Either opens the side bar's
// Comments, on it.
export function TalkBtn({ p, at }: { p: PageRec; at: string }) {
  const detail = usePageDetail(p);
  const r = useApp((s) => s.route);
  const sheet = useMedia(BAR_SHEET);
  const [folded, fold] = useBarFold(p);
  if (!p.can_comment) return null;
  const here = openOf(detail).filter((c) => c.place === at);
  if (!here.length && p.archived) return null;
  const needs = here.some((c) => noteQuestion(c) || (c.thread && threadRow(c.thread)?.effective === "needs"));
  const open = () => {
    setFull(false); // they're beside it, which full screen hides
    setPageUi({ talk: true, talkOn: at, talkAt: here.at(-1)?.id || null });
    if (sheet ? !r.bar : folded) fold();
    else if (r.thread) location.hash = sheet ? barLinks(p, r, sheet).href() : barLinks(p, r, sheet).base;
    if (!here.length) requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-nbox="${NEW}"]`)?.focus()));
  };
  return (
    <button className={`wg-talk${here.length ? " has-some" : ""}${needs ? " is-needs" : ""}`} type="button" aria-label={here.length ? plural(here.length, "comment") : "Comment on it"} title={here.length ? plural(here.length, "open comment") : "Comment on it"} onClick={open}>
      <Icon name="comment" />
      {here.length || null}
    </button>
  );
}
