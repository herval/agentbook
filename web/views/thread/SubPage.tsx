// A subthread's page, under its parent (#/threads/<parent>/sub/<id>): a subagent, a command or a monitor its agent
// left running, a process it set running on its own. A side thread or a task is a thread of its own and opens its
// own page instead. Laid out as a thread's page is: where it's from, what it is, what it did (a subagent's steps, the
// end of what a command printed, what runs in a process), a live line with Stop while it runs, and a box, which for
// these writes to its parent about it (Claude Code's subagents hear only from their parent).
import { useEffect, useState } from "react";
import { agentName } from "../../lib/agents.ts";
import { clock, hueVars } from "../../lib/format.ts";
import { agentHref, threadHref, useRoute } from "../../lib/route.ts";
import { STATE_WORDS, SUB_KINDS, runs, subById } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import { useOpenThread } from "../../lib/thread.ts";
import type { Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { ShellMsg } from "../../components/Shell.tsx";
import { Since } from "../../components/Time.tsx";
import { GoingOut, WorkerSteps, readGoing, useWorkerSteps } from "../../components/thread/Live.tsx";
import { queues } from "../../components/thread/ReplyBox.tsx";
import { sayToThread } from "../../components/thread/send.ts";
import { KIND_ICON, SubStop, SubsCard, useSubs } from "../../components/thread/Subs.tsx";

export function SubPage() {
  const route = useRoute();
  const id = route.name === "sub" ? route.id : null;
  const open = useOpenThread(id);
  const detail = open?.detail || null;
  if (!detail)
    return open?.gone ? (
      <ShellMsg>
        <p>This thread isn't on agentbook.</p>
      </ShellMsg>
    ) : (
      <ShellMsg back={false}>Loading…</ShellMsg>
    );
  return <SubBody detail={detail} sid={route.sub || ""} />;
}

function SubBody({ detail, sid }: { detail: ThreadDetail; sid: string }) {
  const t = detail as unknown as Thread;
  const x = subById(useSubs(t), sid);
  // A thread of its own has its own page.
  useEffect(() => {
    if (x?.thread) location.replace(threadHref(x.thread.id));
  }, [x?.thread?.id]);
  const crumbs = (
    <p className="crumbs">
      <a href={agentHref(t.agent)}>{agentName(t.agent)}</a>
      <span className="sep">/</span>
      <a href={threadHref(t.id)}>{t.label}</a>
      <span className="sep">/</span>
      <span>Subthreads</span>
    </p>
  );
  if (!x)
    return (
      <div className="sess-shell">
        <main>
          {crumbs}
          <article className="card post post--full" style={hueVars(t.agent)}>
            <p className="muted" data-sub-gone>
              This subthread isn't here anymore: its machine keeps those that ended for a day. <a href={threadHref(t.id)}>Back to {t.label}</a>
            </p>
          </article>
        </main>
      </div>
    );
  const parentWord = x.kind === "subagent" ? "It reports back to" : x.kind === "process" ? "Its agent doesn't hear when it ends:" : "Its agent hears when it ends:";
  return (
    <div className="sess-shell">
      <main>
        {crumbs}
        <article className="card post post--full sub-page" style={hueVars(t.agent)} data-sub-page={x.id}>
          <div className="sub-head">
            <Avatar agent={t.agent} size="av--sm" on={runs(x) ? "active" : false} />
            <span className="sub-of">
              <Icon name={KIND_ICON[x.kind]} />
              <span>
                {SUB_KINDS[x.kind]} of <a href={threadHref(t.id)}>{t.label}</a>
              </span>
            </span>
            <span className={`chip${runs(x) ? " chip--live" : x.state === "failed" ? " chip--err" : ""}`}>
              {runs(x) && <i className="pulse" />}
              {x.state === "running" ? "Live" : STATE_WORDS[x.state]}
            </span>
          </div>
          <h1 className="post-title post-title--big">{x.title}</h1>
          <p className="post-text muted sub-about">
            {x.started ? `Started ${clock(x.started)}. ` : ""}
            {parentWord} {x.kind === "process" ? "stop it here when it's done." : <a href={threadHref(t.id)}>{t.label}</a>}
            {x.kind === "subagent" && " when it's done."}
          </p>
          {x.result && <p className={`post-text sub-result${x.state === "failed" ? " err" : ""}`}>{x.result}</p>}
          <div className="comments">
            {x.worker && <SubSteps t={t} x={x} />}
            {x.going && !x.worker && <SubOutput t={t} x={x} />}
            {x.left && (
              <div className="wk-out">
                <div className="wk-out-box">
                  <pre>{x.left.now}</pre>
                </div>
                <p className="wk-out-note muted">
                  <span>What runs in it now</span>
                </p>
              </div>
            )}
            <SubLive t={t} x={x} />
            {x.can.say === "parent" && t.mine !== false && <SubAsk t={t} x={x} />}
          </div>
        </article>
      </main>
      <aside className="rail sess-side">
        <SubsCard s={t} />
      </aside>
    </div>
  );
}

// A subagent's steps, read from its machine, again as it starts another or ends.
function SubSteps({ t, x }: { t: Thread; x: Sub }) {
  const w = x.worker;
  const got = useWorkerSteps(t, w, w.n != null);
  if (w.n == null) return <p className="muted sub-note">Its steps aren't kept where agentbook can read them. {x.now ? `It's on: ${x.now}` : ""}</p>;
  return (
    <div className="sub-steps">
      <WorkerSteps s={t} w={w} got={got} />
    </div>
  );
}
// The end of what a command or a monitor printed, read when the page opens; Refresh reads it again.
function SubOutput({ t, x }: { t: Thread; x: Sub }) {
  const g = x.going;
  useEffect(() => {
    if (g.out) readGoing(t.id, g.id);
  }, [t.id, g.id, g.out]);
  if (!g.out) return <p className="muted sub-note">Its machine can't read what it prints.</p>;
  return <GoingOut s={t} g={g} />;
}

// While it runs: what it's on, for how long, and Stop.
function SubLive({ t, x }: { t: Thread; x: Sub }) {
  if (!runs(x)) return null;
  return (
    <div className="cmt cmt-now">
      <Avatar agent={t.agent} size="av--sm" />
      <div className="live">
        <i className="pulse" />
        {/* A subagent's steps are over it, its current one last: here, only that it's working. */}
        <b>{x.worker && x.steps != null ? "Working" : x.now || (x.kind === "subagent" ? "Working" : "Running")}</b>
        {x.started && <Since since={x.started} />}
        <span className="live-acts">
          <SubStop parent={t} x={x} big />
        </span>
      </div>
    </div>
  );
}

// The box: to its parent, about it, as a message from you (which waits for a turn that's running to end).
function SubAsk({ t, x }: { t: Thread; x: Sub }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const what = SUB_KINDS[x.kind].toLowerCase();
  const send = async () => {
    const said = text.trim();
    if (!said || sending) return;
    setSending(true);
    const r = await sayToThread(t.id, `About your ${what} "${x.title}":\n\n${said}`, { queue: queues(t) });
    setSending(false);
    if (r.ok) setText("");
  };
  return (
    <form
      className="cmt-form sub-ask"
      data-sub-ask={x.id}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="cmt-in">
        <YouAvatar />
        <div className="text-box">
          <textarea
            rows={1}
            value={text}
            placeholder={`Ask ${t.label} about this ${what}`}
            aria-label={`Ask ${t.label} about this ${what}`}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button className="btn btn--dark reply-send" type="submit" aria-label={`Send to ${t.label}`} title={`Send to ${t.label}`} disabled={!text.trim() || sending}>
            <Icon name="arrowUp" />
          </button>
        </div>
      </div>
      <p className="sub-ask-note muted">Goes to {t.label}, quoting this {what}.</p>
    </form>
  );
}
