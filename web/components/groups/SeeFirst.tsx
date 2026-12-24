// Something of yours going in a group others are in (groups.ts's groupAsk): who'll see it, said first, and the button
// that puts it there. In the group's card (`kind`), and on a task's page as its group is picked (tasks/Links.tsx).
import { useEffect, useRef } from "react";
import { listWords } from "../../lib/agents.ts";
import type { GroupRow } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { useGroupUi } from "./groups.ts";

export function SeeFirst({ g, kind }: { g: GroupRow; kind: "page" | "note" | "task" }) {
  const ask = useGroupUi((s) => (s.ask?.gid === g.id && s.ask.kind === kind ? s.ask : null));
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ask) go.current?.focus({ preventScroll: true });
  }, [ask]);
  if (!ask) return null;
  const close = () => useGroupUi.setState({ ask: null });
  return (
    <div className="gnote-ask" role="alertdialog" aria-label={`Put "${ask.title}" in ${g.name}`} onKeyDown={(e) => e.key === "Escape" && close()}>
      <p>
        {listWords(ask.readers.map((u) => `@${u}`))} will see "{ask.title}".
      </p>
      <div className="gnote-ask-acts">
        <button
          ref={go}
          className="btn btn--sm btn--dark"
          type="button"
          onClick={() => {
            close();
            ask.run();
          }}
        >
          Put in {g.name}
        </button>
        <button className="icon-btn" type="button" aria-label="Close" title="Close" onClick={close}>
          <Icon name="x" />
        </button>
      </div>
    </div>
  );
}
