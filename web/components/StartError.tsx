// Why a thread couldn't start, wake or resume, or a message couldn't get to one, everywhere that shows: a thread's card,
// its row, the board, the Chat, a page's threads, a doc's comments, a subthread's tab, under a message, over a box. One
// box says it, with the button that puts it right: Trust and retry for a folder Claude Code doesn't trust yet, Accept and
// retry for Full access nobody accepted there (as Claude Code's own prompts would), else Retry.
import { useState } from "react";
import type { ReactNode } from "react";
import { unaccepted } from "../../plugin/shared/full-access.ts";
import { waits } from "../lib/agents.ts";
import { post } from "../lib/api.ts";
import { refusedStart, untrustedIn } from "../lib/start-error.ts";
import { agentOf, useApp } from "../lib/store.ts";
import { toast } from "../lib/toast.ts";
import type { LaunchRow as Launch } from "../lib/types.ts";
import { ErrorBox } from "./ErrorBox.tsx";
import { Icon } from "./Icon.tsx";

const FIX = {
  trust: { icon: "check", label: "Trust and retry", busy: "Trusting…" },
  accept: { icon: "check", label: "Accept and retry", busy: "Accepting…" },
  retry: { icon: "sync", label: "Retry", busy: "Retrying…" },
} as const;
type Fix = keyof typeof FIX;

function FixButton({ fix, at, again }: { fix: Fix; at: string; again: string }) {
  const [busy, setBusy] = useState(false);
  const { icon, label, busy: doing } = FIX[fix];
  return (
    <button
      className="btn btn--sm btn--dark"
      type="button"
      data-fix={fix}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await post(`${at}/${fix}`, {});
        if (!r.ok) setBusy(false);
        else if (r.data.queued) toast(waits(r.data, again));
      }}
    >
      <Icon name={icon} />
      {busy ? doing : label}
    </button>
  );
}

// Accept never shows without the warning: what Claude Code says there, and whom accepting covers.
export function FullWarning({ agent }: { agent: string }) {
  const { name, machine } = useApp((st) => agentOf(agent, st.data));
  return (
    <>
      Claude Code runs commands without asking you, even dangerous ones. Anthropic says to use Full access only in a sandbox with limited internet that's easy to restore, and you accept all responsibility for what runs. Covers every {name} thread in Full access{machine ? ` on ${machine}` : ""}.
    </>
  );
}

// `at`: what's fixed, a start or a message (`${at}/trust`, `${at}/accept`, `${at}/retry`), when whoever looks may press
// it. `retry`: whether it can go again as it went. `again`: what happens once a machine that's off is back. `more`: the
// buttons beside it.
export function RefusedBox({ error, agent, title, at, retry = false, again = "the thread starts", more, className }: { error: string; agent: string; title: ReactNode; at?: string; retry?: boolean; again?: string; more?: ReactNode; className?: string }) {
  const dir = untrustedIn(error);
  const full = !dir && unaccepted(error);
  const fix: Fix | null = !at ? null : dir ? "trust" : full ? "accept" : retry ? "retry" : null;
  return (
    <ErrorBox
      className={className}
      icon={dir || full ? "lock" : "alert"}
      title={full ? "Full access isn't accepted yet" : title}
      text={
        dir ? (
          <>
            Claude Code doesn't trust <span className="path">{dir}</span>
          </>
        ) : full ? (
          <FullWarning agent={agent} />
        ) : (
          error
        )
      }
      actions={
        fix || more ? (
          <>
            {fix && <FixButton fix={fix} at={at} again={again} />}
            {more}
          </>
        ) : undefined
      }
    />
  );
}

// Whether Claude Code's refusal of a start can be put right from here: a thread's own wake or resume, or a new session's.
const fixable = (l: Launch) => !l.archived && (l.resume ? !!l.post : !!l.named && !l.teleport);
// One that couldn't start for another reason (no `claude` command, git losing its connection) goes again as it went, on
// the same card. Not a side thread's or a message's, which go again from their thread.
const retriable = (l: Launch) => !l.archived && !l.resume && !l.teleport && !l.side_of;

// A start that couldn't start. `may`: whether whoever looks may fix it.
export function StartError({ launch: l, title = "Couldn't start the thread", may = true, more, className }: { launch: Launch; title?: ReactNode; may?: boolean; more?: ReactNode; className?: string }) {
  if (!l.error) return null;
  const at = may && (refusedStart(l.error) ? fixable(l) : retriable(l)) ? `/api/launches/${encodeURIComponent(l.id)}` : undefined;
  return <RefusedBox error={l.error} agent={l.agent} title={title} at={at} retry more={more} className={className} />;
}
