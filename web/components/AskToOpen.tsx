// In place of someone else's page, widget or HTML file, in a browser that can't keep it from sending out what you type
// (lib/open-theirs.ts): who made it, what it could do, and Open.
import { askWords } from "../../plugin/shared/holds-code.ts";
import { openTheirs } from "../lib/open-theirs.ts";

export function AskToOpen({ on, who, what }: { on: string; who?: string | null; what: string }) {
  return (
    <div className={`ask-open${what === "page" || what === "file" ? " is-app" : ""}`}>
      <p>{askWords(navigator.userAgent, who, what)}</p>
      <button className="btn btn--sm btn--dark" type="button" onClick={() => openTheirs(on)}>
        Open
      </button>
    </div>
  );
}
