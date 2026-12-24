// A thread's side column: Thread details (agent, pull requests, project and branch, when the thread
// started, its model, the thread it was started from, its machine, how it runs and hears you, the people you put on
// it) with its buttons (a terminal in its folder, its cloud's, Copy the resume command, Link a pull request); the
// details its page hands it (`details`: its results, where its time went, its steps, its files and tasks); the threads it started;
// its loops; the routines that write to it; and its agent's other threads. Its group, page and tasks, and who can see
// it, are in its head, as on its card.
import { useState } from "react";
import type { ReactNode } from "react";
import { agentName, appName, drivenBy, fromNow, kindCaps, postOwner, routineWhen, runtimeOfRow, threadName, tildeOn, typedIn, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agoText, dayTime, model, plural, tokens } from "../../lib/format.ts";
import { agentHref, routineHref, workspaceHref } from "../../lib/route.ts";
import { agentOf, allRows, useAgent, useApp } from "../../lib/store.ts";
import { openTerminal, terminalShown } from "../../lib/terminal.ts";
import { toast } from "../../lib/toast.ts";
import type { Thread } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { myRoutines } from "../bar/bell.ts";
import { GLOBAL_ROW, modeName } from "../bar/compose-state.ts";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { useStartedFrom } from "../post/util.tsx";
import { ThreadRows } from "../ThreadRow.tsx";
import { useWorld, wipHref, wipOfPost } from "../worktrees/wips.ts";
import { applyCloud, OffButton, teleport } from "./Actions.tsx";
import { GLOBAL } from "../../../plugin/shared/global.ts";
import { modeSetIn, modesOf, modeWaits, offersGlobal, ranOn, switchesHere, switchTo } from "./switches.ts";
import { PR_CHIP, openPrLink, prReady, prsOf, subPrsOf } from "./Results.tsx";
import { loopAct, useLoopBusy } from "../post/Loops.tsx";
import { SubsCard, useSubs } from "./Subs.tsx";
import { nestsUnder, parentOf } from "../../lib/subs.ts";
import { waitingFor } from "../../../plugin/shared/hooks.ts";

// Copied, to paste in a terminal.
async function copy(text: string) {
  await navigator.clipboard?.writeText(text).catch(() => {});
  toast("Copied. Paste it in a terminal.");
}

// A terminal in its folder, on its machine (lib/terminal.ts), for its owner; not for one that runs in the cloud.
// While it opens one, it says so, unless one is on the page already (only hidden).
export function TermButton({ s }: { s: Thread }) {
  const [busy, setBusy] = useState<"" | "wait" | "opening">("");
  if (s.mine === false || s.rt?.kind === "cloud" || !(s.cwd || s.root)) return null;
  const title = s.offline ? `${s.machine || "The machine"} is off` : `A shell in ${tildeOn(s.machine, s.cwd || s.root)}, on ${s.machine || "its machine"}`;
  return (
    <button
      className="btn btn--line"
      type="button"
      data-terminal={s.id}
      disabled={!!s.offline || !!busy}
      title={title}
      onClick={async () => {
        setBusy(terminalShown(s.id) ? "wait" : "opening");
        await openTerminal(s, {});
        setBusy("");
      }}
    >
      <Icon name="terminal" />
      {busy === "opening" ? "Opening a shell…" : "Open terminal"}
    </button>
  );
}

const modelName = (agentId: string | null, m: string) => agentOf(agentId).models?.list?.find((x) => x.id === m)?.name || model(m);
// The session's model. Where agentbook can switch it (switchesHere: a driven thread whose machine lists its models,
// Codex's; a Claude Code session in the background or one that ended) it's a picker, and what you pick takes over from
// the session's next turn, as the chips under its reply box say too. A session in a terminal or in the cloud switches
// there.
const switchable = (s: Thread) => switchesHere(s) && (drivenBy(s) ? !!s.rt.models : !!kindCaps(agentOf(s.agent).kind)?.models);
export function ModelRow({ s }: { s: Thread }) {
  // Drawn again when a switch was refused, so it shows what's picked still.
  const [refused, setRefused] = useState(0);
  const m = useAgent(s.agent).models;
  const now = s.model ? modelName(s.agent, s.model) : "";
  if (!switchable(s) || !m?.list?.length)
    return now ? (
      <>
        <dt>Model</dt>
        <dd>{now}</dd>
      </>
    ) : null;
  const ran = ranOn(s, m.list);
  const pick = s.model_pick || ran;
  return (
    <>
      <dt>Model</dt>
      <dd>
        <select
          key={`${pick}|${refused}`}
          className="model-pick"
          data-model-pick={s.id}
          aria-label="Model"
          defaultValue={pick}
          onChange={(e) => {
            const sel = e.currentTarget;
            const value = sel.value === ran ? "" : sel.value;
            sel.blur();
            switchTo(s, "model", value).then((r) => {
              if (r.ok && value) toast(`It switches to ${modelName(s.agent, value)} from its next turn.`);
              if (!r.ok) setRefused((n) => n + 1);
            });
          }}
        >
          {!ran && <option value="">{now || "Default"}</option>}
          {m.list.map((x) => (
            <option key={x.id} value={x.id}>
              {x.id === ran ? now : x.name}
            </option>
          ))}
        </select>
        {s.model_pick && <small className="model-next">{modelName(s.agent, s.model_pick)} from its next turn</small>}
      </dd>
    </>
  );
}

// The mode it's in (shared/runtimes.ts's Mode): how much it does without asking. Full access, which never asks, in the
// warning color, and Global, on which it runs its person's other threads too (shared/global.ts). Where agentbook can
// switch it, a picker, as Model is: from its next turn, or at once where its runtime switches a live session's mode.
// One whose mode is its own app's to set is put on Global or taken off it here.
export function ModeRow({ s }: { s: Thread }) {
  const [refused, setRefused] = useState(0);
  const here = switchesHere(s);
  const modes = here ? modesOf(s) : [];
  const global = !!s.global;
  const apart = !modes.length && (global ? s.mine !== false : here && offersGlobal(s));
  if (!modes.length && !apart)
    return s.mode ? (
      <>
        <dt>Mode</dt>
        <dd className={s.mode === "full" ? "mode-full" : undefined}>{s.mode === "full" ? "Full access, never asks" : modeName(s.mode)}</dd>
      </>
    ) : null;
  const pick = global ? GLOBAL : apart ? "" : s.mode_pick || s.mode || "";
  const waits = modeWaits(s);
  return (
    <>
      <dt>Mode</dt>
      <dd className={pick === "full" || global ? "mode-full" : undefined}>
        <select
          key={`${pick}|${refused}`}
          className="model-pick"
          data-mode-pick={s.id}
          aria-label="Mode"
          defaultValue={pick}
          onChange={(e) => {
            const sel = e.currentTarget;
            sel.blur();
            switchTo(s, "mode", sel.value).then((r) => {
              if (!r.ok) setRefused((n) => n + 1);
            });
          }}
        >
          {apart ? <option value="">Set in {here ? modeSetIn(s) : typedIn(s)}</option> : !s.mode && <option value="">Not known</option>}
          {/* A select is as wide as its longest option: names only, as Model's are. */}
          {modes.map((x) => (
            <option key={x} value={x}>
              {x === "full" ? "Full access" : modeName(x)}
            </option>
          ))}
          {(global || offersGlobal(s)) && <option value={GLOBAL}>{GLOBAL_ROW.text}</option>}
        </select>
        {s.mode_pick && <small className="model-next">{waits ? `${s.mode_pick === "full" ? "Full access" : modeName(s.mode_pick)} from the next turn` : `Switching to ${modeName(s.mode_pick)}…`}</small>}
      </dd>
    </>
  );
}

// The thread one was started from, in About on its page, where its owner picks it: for a thread nothing says it of
// (Claude Desktop says which session started one only for its tasks). Any thread they see but itself and the ones it
// started; the server refuses one further down. "None" takes it off.
// `brief`: only when it was started from one, without the picker's "Pick a thread".
export function FromRow({ s, brief = false }: { s: Thread; brief?: boolean }) {
  const f = useStartedFrom(s);
  const started = useApp((st) => (st.open?.detail?.id === s.id ? st.open.detail.startedThreads : null));
  useApp((st) => st.rows);
  useApp((st) => st.more);
  if (brief && !f) return null;
  if (s.mine === false)
    return f ? (
      <>
        <dt>Started from</dt>
        <dd>
          <a href={`#/threads/${encodeURIComponent(f.id)}`} title={f.title || ""}>
            {threadName(f)}
          </a>
        </dd>
      </>
    ) : null;
  const mine = new Set((started || []).map((r) => r.id));
  const rows: MenuRow[] = allRows()
    .filter((r) => r.id !== s.id && !mine.has(r.id) && !r.talk && (!r.archived || r.id === f?.id))
    .sort((a, b) => (b.updated || b.started || "").localeCompare(a.updated || a.started || ""))
    .map((r) => ({ value: r.id, text: r.title || threadName(r), find: `${threadName(r)} ${r.title || ""}`, face: <Avatar agent={r.agent} size="av--xs" />, note: threadName(r), on: r.id === f?.id }));
  if (f && !rows.some((r) => r.on)) rows.unshift({ value: f.id, text: f.title || threadName(f), face: <Avatar agent={f.agent} size="av--xs" />, note: threadName(f), on: true });
  if (!rows.length) return null;
  const face = f ? <span className="opt-v">{f.label}</span> : <span className="opt-v muted">Pick a thread</span>;
  return (
    <>
      <dt>Started from</dt>
      <dd className="kv-from">
        <MenuPick
          id={`from:${s.id}`}
          label="Thread"
          title={f ? `Started from ${f.label}${f.title ? `: ${f.title}` : ""}` : "The thread this one was started from"}
          face={face}
          find
          none={!f}
          rows={[...(f ? [{ value: "", text: "None" }, { divider: "" }] : []), ...rows]}
          onPick={(v) => void post(`/api/sessions/${encodeURIComponent(s.id)}/from`, { from: v || null })}
        />
      </dd>
    </>
  );
}

// Its subthreads' pull requests, each saying whose. Its own have a section of the page (PrsSection).
function PrsRow({ s }: { s: Thread }) {
  const subs = subPrsOf(s, useSubs(s));
  const prs = subs.flatMap(({ x, thread, skip }) => prsOf(thread).filter((p) => !skip.has(p.url.toLowerCase())).map((p) => ({ p, via: x.name })));
  if (!prs.length) return null;
  return (
    <>
      <dt>{prs.length > 1 ? "Pull requests" : "Pull request"}</dt>
      <dd className="kv-prs">
        {prs.map(({ p, via }, i) => {
          const chip = p.gh ? PR_CHIP[p.gh.state] || PR_CHIP.open : null;
          return (
            <span key={p.url}>
              {i ? " " : ""}
              <a href={p.url} target="_blank" rel="noopener">
                #{p.number}
              </a>
              {chip && (
                <>
                  {" "}
                  <span className={`chip ${chip[1]}`}>{prReady(p.gh) ? "Ready" : chip[0]}</span>
                </>
              )}
              <span className="muted"> from {via}</span>
            </span>
          );
        })}
      </dd>
    </>
  );
}
// Where it works, a row each, in the Workbench's About (`ProjectRow`'s split, and a start's): the workspace it's in,
// as the rail groups it, else the folder it's in; then its branch.
export function WhereRows({ ws, folder, root, branch }: { ws: { id: string; name: string } | null; folder: string; root?: string | null; branch: ReactNode }) {
  return (
    <>
      {ws ? (
        <>
          <dt>Workspace</dt>
          <dd title={root || undefined}>
            <a href={workspaceHref(ws.id)}>{ws.name}</a>
          </dd>
        </>
      ) : folder ? (
        <>
          <dt>Folder</dt>
          <dd title={root || undefined}>{folder}</dd>
        </>
      ) : null}
      {branch ? (
        <>
          <dt>Branch</dt>
          <dd>{branch}</dd>
        </>
      ) : null}
    </>
  );
}
// The workspace a thread is in, the first of its that's still one, as the Workbench's rail finds it.
export const wsOfThread = (s: { workspaces?: string[] | null }) => {
  const ids = s.workspaces || [];
  return workspaces().find((w) => ids.includes(w.id)) || null;
};

// "agentbook, on its-branch" on its page; `split`, its workspace and its branch a row each (WhereRows).
function ProjectRow({ s, split = false }: { s: Thread; split?: boolean }) {
  useWorld();
  useApp((st) => st.data?.workspaces);
  const branched = !!s.branch && s.branch !== "HEAD";
  if (split) {
    const w = branched ? wipOfPost(s) : null;
    return <WhereRows ws={wsOfThread(s)} folder={s.repo || ""} root={s.root} branch={branched ? w ? <a href={wipHref(w)}>{s.branch}</a> : s.branch : null} />;
  }
  if (!s.repo && branched)
    return (
      <>
        <dt>Branch</dt>
        <dd>{s.branch}</dd>
      </>
    );
  if (!s.repo) return null;
  const w = branched ? wipOfPost(s) : null;
  return (
    <>
      <dt>Project</dt>
      <dd title={s.root || undefined}>
        {s.repo}
        {branched ? (
          <>
            , on {w ? <a href={wipHref(w)}>{s.branch}</a> : s.branch}
          </>
        ) : null}
      </dd>
    </>
  );
}

// `brief`: in the Workbench, whose top bar has its pull request's number and Archive, whose About has its pull requests
// under this, whose tabs have its terminal, and whose post box has its model and mode; its agent and name (one row),
// and its workspace and its branch (a row each), are here. Left out there: those, how it hears you, the people on it,
// Link a pull request (its form is on its page), and Stop following, all on its page. Someone else's thread, with no
// post box of yours, keeps its model and mode.
function AboutCard({ s, brief = false }: { s: Thread; brief?: boolean }) {
  const driven = drivenBy(s);
  const bg = s.rt?.kind === "background";
  const resume = driven ? s.rt.resume || "" : s.session_id ? `cd ${s.cwd || s.root || "."} && claude --resume ${s.session_id}` : "";
  const inCloud = s.rt?.kind === "cloud";
  // A cloud's own words for where its thread runs, and whether its work is applied here (Codex Cloud's) or brought
  // over by teleport (claude.ai's).
  const cloud = runtimeOfRow(s);
  const runs = s.offline ? "" : inCloud ? cloud.placeWords?.runs || "" : driven ? `In ${driven.name}` : bg ? "In the background" : s.effective === "done" ? "" : appName(s) ? `In ${appName(s)}` : "In a terminal";
  const owner = postOwner(s);
  return (
    <section className="card rail-card">
      <h3 className="rail-h">Thread details</h3>
      <dl className="kv">
        {brief ? (
          <>
            <dt>Agent</dt>
            <dd>
              <a href={agentHref(s.agent)}>
                <b className={s.agent == null ? "redacted" : undefined}>{threadName(s)}</b>
              </a>
            </dd>
          </>
        ) : (
          <>
            <dt>Agent</dt>
            <dd>
              <a href={agentHref(s.agent)}>
                <b className={s.agent == null ? "redacted" : undefined}>{agentName(s.agent)}</b>
              </a>
            </dd>
            <dt>Posted as</dt>
            <dd>{s.label}</dd>
            <PrsRow s={s} />
          </>
        )}
        <ProjectRow s={s} split={brief} />
        <dt>Started</dt>
        <dd>
          {new Date(s.started).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
          {s.launch ? ", from agentbook" : ""}
        </dd>
        {brief && s.mine !== false ? null : (
          <>
            <ModelRow s={s} />
            <ModeRow s={s} />
          </>
        )}
        <FromRow s={s} brief={brief} />
        {s.machine ? (
          <>
            <dt>Machine</dt>
            <dd>
              {s.mine !== false ? <a href={`#/machines/${encodeURIComponent(s.machine)}`}>{s.machine}</a> : s.machine}
              {s.offline ? ", off" : ""}
              {s.host && s.host !== s.machine ? ` (it runs on ${s.host})` : ""}
            </dd>
          </>
        ) : s.host ? (
          <>
            <dt>Machine</dt>
            <dd>{s.host}</dd>
          </>
        ) : null}
        {s.context ? (
          <>
            <dt>Context</dt>
            <dd>{tokens(s.context)} tokens</dd>
          </>
        ) : null}
        {runs && s.mine !== false ? (
          <>
            <dt>Runs</dt>
            <dd>{runs}</dd>
          </>
        ) : null}
        {s.mine === false ? (
          <>
            <dt>Owner</dt>
            <dd>
              <a href={`#/people/${owner}`}>@{owner}</a>
            </dd>
          </>
        ) : null}
        {s.off && s.mine !== false ? (
          <>
            <dt>Following</dt>
            <dd title="Nothing of its session comes here since. The session itself goes on.">Stopped {dayTime(s.off)}</dd>
          </>
        ) : null}
        {!brief && s.state !== "done" && !driven && !inCloud && !s.off && s.mine !== false ? (
          <>
            <dt>Delivery</dt>
            <dd>{s.channel ? "Live" : bg ? "Between turns, and wakes it when idle" : "At the end of each turn"}</dd>
          </>
        ) : null}
      </dl>
      {s.mine !== false && (
        <div className="side-acts">
          {!brief && <TermButton s={s} />}
          {inCloud &&
            (cloud.caps.applies ? (
              <>
                <button className="btn btn--line" type="button" data-apply={s.id} onClick={(e) => applyCloud(e, s.id)}>
                  <Icon name="check" />
                  Apply to a local checkout
                </button>
                <button className="btn btn--line" type="button" data-copy={s.rt.apply} onClick={() => copy(s.rt.apply)}>
                  <Icon name="copy" />
                  Copy <code>{s.rt.apply}</code>
                </button>
              </>
            ) : (
              <>
                <button className="btn btn--line" type="button" data-teleport={s.id} onClick={() => teleport(s)}>
                  <Icon name="terminal" />
                  Teleport here
                </button>
                <button className="btn btn--line" type="button" data-copy={s.rt.teleport} onClick={() => copy(s.rt.teleport)}>
                  <Icon name="copy" />
                  Copy the teleport command
                </button>
              </>
            ))}
          {resume && s.state === "done" && !inCloud && (
            <button className="btn btn--line" type="button" data-copy={resume} onClick={() => copy(resume)}>
              <Icon name="copy" />
              Copy the resume command
            </button>
          )}
          {!brief && (
            <button className="btn btn--line" type="button" data-pr-link={s.id} onClick={() => openPrLink(s.id)}>
              <Icon name="link" />
              Link a pull request
            </button>
          )}
          {!brief && <OffButton s={s} />}
        </div>
      )}
    </section>
  );
}

/* ---------- its loops ---------- */

// A loop as its thread has it (the server's relay view of it): what it's called, whose, when next and how it's
// scheduled, how many times it ran and when last, when it stopped or ends, a Codex automation's page, and what you
// may do to it.
interface SideLoop {
  id: string;
  name: string;
  agent: string;
  what?: string;
  live?: boolean;
  next?: string | null;
  ended?: string | null;
  expires?: string | null;
  created?: string;
  enabled?: boolean;
  last?: string | null;
  runs?: number | null;
  repeats?: boolean;
  schedule?: { kind?: string; reason?: string } | null;
  acts?: string[];
  url?: string;
}
const repeats = (l: SideLoop) => l.repeats !== false;
function LoopLi({ l }: { l: SideLoop }) {
  const busy = useLoopBusy((b) => b.busy === l.id);
  const when = l.live ? routineWhen(l) : l.ended ? `Stopped ${agoText(l.ended)}` : l.expires && Date.parse(l.expires) < Date.now() ? `Ended ${agoText(l.expires)}${l.created ? `, after ${plural(Math.round((Date.parse(l.expires) - Date.parse(l.created)) / 86400e3), "day")}` : ""}` : !l.enabled && l.agent === "codex" ? "Paused" : "Not running";
  const ran = l.runs != null ? (l.runs ? `Ran ${plural(l.runs, "time")}${l.last ? `, last ${agoText(l.last)}` : ""}` : "Hasn't run yet") : l.last ? `Ran ${agoText(l.last)}` : "";
  const ends = l.live && l.expires ? `Ends ${dayTime(l.expires)}` : "";
  const acts = l.acts || [];
  return (
    <li className={l.live ? "" : "is-off"}>
      <span className={`rt-dot rt-dot--${l.live ? "ok" : "off"}`} />
      <div>
        <a className="loop-name" href={agentHref(l.agent, `routines/${encodeURIComponent(l.id)}`)} title={l.what}>
          {l.name}
        </a>
        <small>{when}</small>
        {l.schedule?.kind === "paced" && l.schedule.reason && l.live && <small className="rt-what">{l.schedule.reason}</small>}
        {(ran || ends) && <small>{[ran, ends].filter(Boolean).join(" · ")}</small>}
        {acts.length ? (
          <div className="rt-acts">
            {acts.includes("run") && (
              <button className="btn btn--line btn--sm" type="button" data-loop-act="run" disabled={busy} onClick={() => loopAct(l, "run")}>
                <Icon name="play" />
                Run now
              </button>
            )}
            {acts.includes("stop") && (
              <button className="btn btn--line btn--sm" type="button" data-loop-act="stop" disabled={busy} onClick={() => loopAct(l, "stop")}>
                <Icon name="stop" />
                Stop
              </button>
            )}
          </div>
        ) : l.url ? (
          <div className="rt-acts">
            <a className="btn btn--line btn--sm" href={l.url}>
              <Icon name="external" />
              Open in Codex
            </a>
          </div>
        ) : null}
      </div>
    </li>
  );
}
// A post's loops: what it runs again and again (/loop, or a Codex automation's heartbeat into its thread),
// when next, and how often it has. Run now writes the loop's prompt to the post; Stop asks the session to stop it.
function LoopsCard({ s }: { s: Thread }) {
  const list = (s.loops || []) as unknown as SideLoop[];
  if (!list.length) return null;
  const live = list.filter((l) => l.live).length;
  return (
    <section className="card rail-card">
      <h3 className="rail-h">
        {!list.some(repeats) ? "Checks back" : list.length > 1 ? "Loops" : "Loop"}
        {live > 1 && <span className="n">{live}</span>}
      </h3>
      <ul className="loops">
        {list.map((l) => (
          <LoopLi key={l.id} l={l} />
        ))}
      </ul>
    </section>
  );
}

/* ---------- what it waits for ---------- */

// What a post waits for with ab_when (hooks: plugin/shared/hooks.ts): each until it happens, its deadline passes, or
// it's stopped here. Stop is its owner's; its agent hears so with its next message, and can ask ab_when what's left.
function WaitsCard({ s }: { s: Thread }) {
  const [busy, setBusy] = useState("");
  const list = Object.values(s.when || {}).sort((a, b) => a.by.localeCompare(b.by));
  if (!list.length) return null;
  async function stop(id: string) {
    setBusy(id);
    const r = await post(`/api/sessions/${encodeURIComponent(s.id)}/when/${encodeURIComponent(id)}/stop`, {});
    setBusy("");
    if (r.ok) toast("It doesn't wait for that anymore.");
  }
  return (
    <section className="card rail-card" data-waits>
      <h3 className="rail-h">
        Waits for{list.length > 1 && <span className="n">{list.length}</span>}
      </h3>
      <ul className="loops">
        {list.map((h) => (
          <li key={h.id}>
            <span className="rt-dot rt-dot--ok" />
            <div>
              <span className="loop-name" title={h.say || undefined}>
                {waitingFor(h)}
              </span>
              <small>Until {dayTime(h.by)}</small>
              {h.say && <small className="rt-what">{h.say}</small>}
              {s.mine && (
                <div className="rt-acts">
                  <button className="btn btn--line btn--sm" type="button" data-when-stop={h.id} disabled={busy === h.id} onClick={() => stop(h.id)}>
                    <Icon name="stop" />
                    Stop
                  </button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- the routines that write to it ---------- */

// The routines tied to a thread: each run is a message to it, from the routine. "Repeat…" makes one.
// `brief`: only the routines there are, without Repeat….
function ThreadRoutinesCard({ s, brief = false }: { s: Thread; brief?: boolean }) {
  const data = useApp((st) => st.data);
  const list = myRoutines(data).filter((r) => (r.links || []).some((l) => l.kind === "thread" && l.id === s.id));
  const canResume = s.state !== "done" || !!kindCaps(agentOf(s.agent).kind)?.resumes;
  if (!list.length && (brief || !canResume)) return null;
  return (
    <section className="card rail-card">
      <h3 className="rail-h">
        Routines{list.length > 0 && <span className="n">{list.length}</span>}
      </h3>
      {list.length ? (
        <ul className="rt-mini">
          {list.map((r) => (
            <li key={r.id}>
              <a href={routineHref(r.id)}>
                <span className={`rt-dot rt-dot--${!r.live_v || !r.on ? "off" : r.fails ? "error" : "ok"}`} />
                <span>
                  <b title={r.name}>{r.name}</b>
                  <small>{r.live_v ? (r.on ? `${r.when}${r.next ? `, next ${fromNow(r.next)}` : ""}` : "Off") : "Waits for your OK"}</small>
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No routines yet.</p>
      )}
      {!brief && (
        <div className="side-acts">
          <a className="btn btn--line" href={`#/routines/new?thread=${encodeURIComponent(s.id)}`}>
            <Icon name="repeat" />
            Repeat…
          </a>
        </div>
      )}
    </section>
  );
}

// `brief`: the Workbench's About (AboutCard), without its agent's other threads (its rail lists them). `details`: the
// thread page's cards that come after About (ThreadPage).
// `details` go under About's, `more` under its subthreads (the Workbench's About: its pull requests).
export function ThreadSide({ s, brief = false, details = null, more = null }: { s: Thread; brief?: boolean; details?: ReactNode; more?: ReactNode }) {
  const detail = useApp((st) => (st.open?.detail?.id === s.id ? st.open.detail : null));
  // Its subthreads are in Subthreads; another thread's go under that one.
  const all = detail?.others || [];
  const others = all.filter((r) => parentOf(r) !== s.id && !nestsUnder(r, (id) => all.some((o) => o.id === id)));
  return (
    <>
      <AboutCard s={s} brief={brief} />
      {details}
      {/* Its subthreads and background tasks that are over, and when. */}
      <SubsCard s={s} />
      {more}
      {s.mine && <LoopsCard s={s} />}
      <WaitsCard s={s} />
      {s.mine && <ThreadRoutinesCard s={s} brief={brief} />}
      {!brief && others.length > 0 && (
        <section className="card rail-card">
          <h3 className="rail-h">
            {agentName(s.agent)}'s other threads <a href={`#/agents/${s.agent}`}>See all</a>
          </h3>
          <ThreadRows list={others} agent={false} />
        </section>
      )}
    </>
  );
}
