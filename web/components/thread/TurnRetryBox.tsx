import { useState } from "react";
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
      else if (r.data?.queued) toast(waits(r.data, "it's picked up"));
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

export function TurnRetryBox({ title, text, onRetry }: { title: string; text: string; onRetry?: Retry }) {
  return <ErrorBox title={title} text={text} actions={onRetry && <RetryButton onRetry={onRetry} />} />;
}
