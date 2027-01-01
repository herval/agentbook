// Only a pick in the @ menu can change a box's destination. Keep that
// choice beside the draft, never as executable text in the message itself.
import { removeFlow, selectionOf, useSelection } from "../../lib/flow-drafts.ts";
import type { FlowMention, FlowScope } from "../../../plugin/shared/api.ts";
import { uuidv7 } from "../../../plugin/shared/ids.ts";
import { post } from "../../lib/api.ts";
import { getDraft, setDraft } from "../../lib/hooks.ts";
import { flowResultHref, go, threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { errorLine } from "../../lib/start-error.ts";
import { toast } from "../../lib/toast.ts";
import { Icon } from "../Icon.tsx";
import { bumpRoutines } from "../routines/routines.ts";

useApp.subscribe((s, was) => {
  if (s.me?.id !== was.me?.id) useSelection.setState({}, true);
});

export type FlowBox = ReturnType<typeof useFlowBox>;
export function useFlowBox(draft: string, scope: FlowScope | null, done?: () => void, format?: (input: string) => string | { input: string; own: string }) {
  const at = useSelection((s) => s[draft]);
  const url = scope && "/api/flow-mentions?" + new URLSearchParams(scope);
  const remove = () => removeFlow(draft);
  const pick = (row: FlowMention) => {
    if (url) useSelection.setState({ [draft]: { row, url } });
  };
  // Synchronous guard for Enter, clicks, and any alternate form submit.
  // A pending or stale flow draft can never fall through to a regular post.
  const send = (text = getDraft(draft)) => {
    const current = selectionOf(draft);
    if (!current) return false;
    if (current.busy) return true;
    if (url !== current.url) {
      toast("The destination changed. Pick the flow again.");
      return true;
    }
    const formatted = format ? format(text) : text;
    const input = (typeof formatted === "string" ? formatted : formatted.input).trim();
    const own = (typeof formatted === "string" ? text : formatted.own).trim();
    if (input.length > 6000) {
      toast("Run input exceeds 6,000 characters.");
      return true;
    }
    const attempt = current.attempt?.input === input && current.attempt.own === own ? current.attempt : { input, own, request: uuidv7() };
    const pending = { ...current, busy: true, attempt };
    useSelection.setState({ [draft]: pending });
    const { id, key, name } = current.row;
    void post<{ routine?: string; thread?: string; lid?: string; id?: string; retry?: boolean }>(url, { id, key, ...attempt }).then(({ ok, data }) => {
      if (selectionOf(draft) !== pending) return;
      const href = data.thread ? threadHref(data.thread) : data.routine && data.id && flowResultHref(data.routine, data.id);
      if (!ok) {
        if (data.retry) useSelection.setState({ [draft]: { ...pending, busy: false, attempt: undefined } });
        if (href) toast(errorLine(data.error), { label: "Open run", run: () => go(href) });
        return;
      }
      if (!href) {
        toast("No reply. Check Runs before starting again.");
        return;
      }
      if (getDraft(draft) === text) setDraft(draft, "");
      remove();
      bumpRoutines();
      done?.();
      toast(data.thread || data.lid ? `Started ${name}.` : `Ran ${name}.`, {
        label: "Open run",
        run: () => {
          const thread = data.lid && useApp.getState().data?.launches?.find((l) => l.id === data.lid)?.post;
          go(thread ? threadHref(thread) : href);
        },
      });
    }).catch(() => toast("No reply. Check Runs before starting again.")).finally(() => {
      if (selectionOf(draft) === pending) useSelection.setState({ [draft]: { ...pending, busy: false } });
    });
    return true;
  };
  return { url: !at && url, row: at?.row, busy: !!at?.busy, pick, remove, send };
}

export function FlowTarget({ flow }: { flow: FlowBox }) {
  const { row } = flow;
  return <div className="flow-to">
    <button type="button" className="flow-to-name" aria-label={`Remove @${row.name}`} disabled={flow.busy}
      onMouseDown={(e) => e.preventDefault()} onClick={flow.remove}>
      <Icon name="branch" /><b>@{row.name}</b><Icon name="x" />
    </button>
    <span className="flow-to-place">{[row.place, row.machine].filter(Boolean).join(" · ")}</span>
    {row.full && <strong className="flow-to-full"><Icon name="unlock" />Full access</strong>}
  </div>;
}

export function RunMention({ flow }: { flow: FlowBox }) {
  return <button type="button" className="btn btn--dark reply-send send-to-agent flow-go" disabled={flow.busy} onClick={() => flow.send()}>
    <Icon name="play" /><span>{flow.busy ? "Running…" : "Run"}</span>
  </button>;
}
