// Claude Code's warning about Full access, where a session couldn't start, wake or resume because nobody accepted it for
// that agent yet (plugin/shared/full-access.ts): what it says, whom accepting covers, and Accept and retry, which accepts
// it as "Yes, I accept" in Claude Code would. The button never shows without the warning.
import { useState } from "react";
import type { ReactNode } from "react";
import { unaccepted } from "../../plugin/shared/full-access.ts";
import { post } from "../lib/api.ts";
import { agentOf, useApp } from "../lib/store.ts";
import type { LaunchRow as Launch } from "../lib/types.ts";
import { ErrorBox } from "./ErrorBox.tsx";
import { Icon } from "./Icon.tsx";

// A start that can be accepted and made again (a thread's own wake or resume is said on its thread).
export const unacceptedStart = (l: Launch) => unaccepted(l.error) && !!l.named && !l.resume && !l.teleport && !l.archived;
export const startAcceptPath = (l: Launch) => `/api/launches/${encodeURIComponent(l.id)}/accept`;

// `accept`: where Accept is posted, when whoever looks may press it. `more`: the buttons beside it.
export function FullAccessBox({ agent, accept, more, className }: { agent: string; accept?: string; more?: ReactNode; className?: string }) {
  const [busy, setBusy] = useState(false);
  const { name, machine } = useApp((st) => agentOf(agent, st.data));
  return (
    <ErrorBox
      className={className}
      icon="lock"
      title="Full access isn't accepted yet"
      text={
        <>
          Claude Code runs commands without asking you, even dangerous ones. Anthropic says to use Full access only in a sandbox with limited internet that's easy to restore, and you accept all responsibility for what runs. Covers every {name} thread in Full access{machine ? ` on ${machine}` : ""}.
        </>
      }
      actions={
        accept || more ? (
          <>
            {accept ? (
              <button
                className="btn btn--sm btn--dark"
                type="button"
                data-accept-full={accept}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await post(accept, {});
                  if (!r.ok) setBusy(false);
                }}
              >
                <Icon name="check" />
                {busy ? "Accepting…" : "Accept and retry"}
              </button>
            ) : null}
            {more}
          </>
        ) : undefined
      }
    />
  );
}
