// The editors that are drawn in the page itself (lib/editors.ts), for what's edited there: once they've loaded, and a way to
// ask for them again when they didn't.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { editorsNow, loadEditors } from "../lib/editors.ts";
import type { EditorKind, Editors } from "../lib/editors.ts";

// `waits`: what's there until they have.
export function WithEditors({ kind, waits, children }: { kind: EditorKind; waits?: ReactNode; children: (editors: Editors) => ReactNode }) {
  const [, setGot] = useState<Editors | null>(null);
  const [failed, setFailed] = useState(0);
  const [tries, setTries] = useState(0);
  const now = editorsNow(kind);
  useEffect(() => {
    if (now) return;
    let on = true;
    loadEditors(kind).then((editors) => on && setGot(editors), () => on && setFailed(tries + 1));
    return () => void (on = false);
  }, [kind, tries, now]);
  if (now) return children(now);
  if (failed <= tries) return waits ?? <p className="muted pg-wait">Loading the editor…</p>;
  return (
    <section className="card empty-card">
      <p>The editor couldn't be loaded: agentbook can't be reached.</p>
      <button className="btn" type="button" onClick={() => setTries(failed)}>
        Try again
      </button>
    </section>
  );
}
