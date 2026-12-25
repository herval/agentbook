import { useState } from "react";
import type { ReactNode } from "react";
import { waits } from "../../lib/agents.ts";
import type { Reply } from "../../lib/api.ts";
import { toast } from "../../lib/toast.ts";
import { ErrorBox } from "../ErrorBox.tsx";
import { Icon } from "../Icon.tsx";

type Retry = () => Promise<Reply>;

export function RetryButton({ onRetry }: { onRetry: Retry }) {
  const [busy, setBusy] = useState(false);
  async function retry() {
    setBusy(true);
    try {
      const r = await onRetry();
      if (!r.ok) setBusy(false);
      else if (r.data?.queued) toast(waits(r.data, "the turn goes on"));
    } catch (err) {
      toast(err.message);
      setBusy(false);
    }
  }
  return (
    <button className="btn btn--line btn--sm" type="button" disabled={busy} onClick={retry}>
      <Icon name="sync" />
      <span>{busy ? "Retrying…" : "Retry"}</span>
    </button>
  );
}

// `more`: its other button.
export function TurnRetryBox({ title, text, onRetry, more }: { title: string; text: ReactNode; onRetry?: Retry; more?: ReactNode }) {
  const actions = (onRetry || more) && (
    <>
      {onRetry && <RetryButton onRetry={onRetry} />}
      {more}
    </>
  );
  return <ErrorBox title={title} text={text} actions={actions} />;
}
