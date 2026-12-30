// Compact right-rail Needs you card shown on Feed in non-Inbox modes (Cards, Compact, Pictures),
// hidden whenever nothing needs attention: questions, threads asking, failing routines, and what someone asks you,
// names you in or put you in (bar/invites.tsx). Each but a question, which has Skip or Deny where it opens, has an X
// that dismisses it: over its time on the row you point at, beside it on a phone.
import type { ReactNode } from "react";
import { threadLabelled, threadName } from "../../lib/agents.ts";
import { ago } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { openInbox } from "../../lib/read.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp, useThreadRow } from "../../lib/store.ts";
import type { Question } from "../../lib/types.ts";
import { Avatar, PersonAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { ASKING_WORDS, dismiss, failingWords, useBellLists } from "../../components/bar/bell.ts";
import type { AskingThread, BellLine, Failing } from "../../components/bar/bell.ts";
import { dismissInvite, inviteHref, inviteIcon, inviteWhat, openedInvite } from "../../components/bar/invites.tsx";
import { dismissable, dismissAsk } from "../../components/thread/DismissAsk.tsx";
import { Coded } from "../../components/thread/Plain.tsx";

function Dismissable({ title, run, children }: { title: string; run: () => void; children: ReactNode }) {
  return (
    <div className="rail-need-box">
      {children}
      <button className="rail-need-x" type="button" title="Dismiss" aria-label={`Dismiss ${title}`} onClick={run}>
        <Icon name="x" />
      </button>
    </div>
  );
}
const said = (title: string) => toast(`Dismissed · ${title}`);

function QuestionRow({ q }: { q: Question }) {
  const s = useThreadRow(q.post);
  const href = threadHref(q.post, `ask=${encodeURIComponent(q.id)}`);
  return (
    <a className="rail-need-row" href={href}>
      <Avatar agent={s?.agent || "claude"} size="av--xs" />
      <span className="rail-need-txt">
        <b>{s?.title || threadLabelled(s) || "Waiting thread"}</b>
        <small>{q.kind === "permission" ? "Permission requested" : <Coded text={q.title || "Needs your answer"} />}</small>
      </span>
      <time>{ago(q.asked)}</time>
    </a>
  );
}

function AskingRow({ s }: { s: AskingThread }) {
  const row = (
    <a className="rail-need-row" href={threadHref(s.id)}>
      <Avatar agent={s.agent} size="av--xs" />
      <span className="rail-need-txt">
        <b>{s.title || threadName(s)}</b>
        <small>{s.asking?.line || ASKING_WORDS[s.asking?.kind || "needs_you"] || "Needs you"}</small>
      </span>
      <time>{ago(s.asking?.at || s.updated)}</time>
    </a>
  );
  if (!dismissable(s)) return row;
  return (
    <Dismissable title={s.title || threadName(s)} run={() => void dismissAsk(s)}>
      {row}
    </Dismissable>
  );
}

function FailingRow({ f }: { f: Failing }) {
  return (
    <Dismissable
      title={f.name}
      run={() => {
        void dismiss(f.key, f.at);
        said(f.name);
      }}
    >
      <a className="rail-need-row" href={f.href}>
        <span className="rail-need-ico">
          <Icon name={f.pipeline ? "branch" : "repeat"} />
        </span>
        <span className="rail-need-txt">
          <b>{f.name}</b>
          <small>{failingWords(f)}{f.error ? ` · ${f.error}` : ""}</small>
        </span>
        {f.at ? <time>{ago(f.at)}</time> : null}
      </a>
    </Dismissable>
  );
}

// Who, what, and when; an ask is answered where it opens (their profile, with Accept and Decline), or in the Inbox.
function InviteRow({ x }: { x: BellLine }) {
  const icon = inviteIcon(x);
  return (
    <Dismissable
      title={x.title}
      run={() => {
        void dismissInvite(x);
        said(x.title);
      }}
    >
      <a className="rail-need-row" data-invite={x.kind} href={inviteHref(x)} onClick={() => openedInvite(x)}>
        {icon ? (
          <span className="rail-need-ico">
            <Icon name={icon} />
          </span>
        ) : (
          <PersonAvatar who={x.by} size="av--xs" />
        )}
        <span className="rail-need-txt">
          <b>{x.title}</b>
          <small>{inviteWhat(x)}</small>
        </span>
        <time>{ago(x.at)}</time>
      </a>
    </Dismissable>
  );
}

// `all`: every one, in a phone's sheet (NeedsSheet.tsx), which scrolls; the column beside the feed has the first few.
export function NeedsRailCard({ all = false }: { all?: boolean }) {
  const { questions, asking, failed, invites, needs } = useBellLists();
  const rows = useApp((s) => s.rows);
  if (!needs) return null;
  const qPostIds = new Set(questions.map((q) => q.post));
  const first = <T,>(xs: T[], n: number) => (all ? xs : xs.slice(0, n));
  const askOnly = asking.filter((s) => !qPostIds.has(s.id) && !rows[s.id]?.archived);
  return (
    <section className="card rail-card" aria-label="Needs you">
      <div className="rail-h-row">
        <h3 className="rail-h">
          Needs you <span className="inbox-pill inbox-pill--sun">{needs}</span>
        </h3>
        <button className="rail-h-act" type="button" onClick={openInbox}>
          Open Inbox
        </button>
      </div>
      <div className="rail-need-list">
        {first(questions, 5).map((q) => (
          <QuestionRow key={q.id} q={q} />
        ))}
        {first(askOnly, 4).map((s) => (
          <AskingRow key={s.id} s={s} />
        ))}
        {first(failed, 3).map((f) => (
          <FailingRow key={f.key} f={f} />
        ))}
        {first(invites, 4).map((x) => (
          <InviteRow key={`${x.kind}:${x.id}:${x.at}`} x={x} />
        ))}
      </div>
    </section>
  );
}
