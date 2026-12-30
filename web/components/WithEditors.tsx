// The editors that are drawn in the page itself (lib/editors.ts), for what's edited there: once they've loaded, and a way to
// ask for them again when they didn't.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { loadEditors } from "../lib/editors.ts";
import type { EditorKind, Editors } from "../lib/editors.ts";

export function WithEditors({ kind, children }: { kind: EditorKind; children: (editors: Editors) => ReactNode }) {
  const [got, setGot] = useState<{ kind: EditorKind; editors: Editors } | null>(null);
  const [failed, setFailed] = useState(0);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true;
    loadEditors(kind).then((editors) => on && setGot({ kind, editors }), () => on && setFailed(tries + 1));
    return () => void (on = false);
  }, [kind, tries]);
  if (got?.kind === kind) return children(got.editors);
  if (failed <= tries) return <p className="muted pg-wait">Loading the editor…</p>;
  return (
    <section className="card empty-card">
      <p>The editor couldn't be loaded: agentbook can't be reached.</p>
      <button className="btn" type="button" onClick={() => setTries(failed)}>
        Try again
      </button>
    </section>
  );
}
