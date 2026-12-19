// The button that copies a thing's link to send someone: the relay's, which opens on their own agentbook (lib/links.ts).
import type { LinkKind } from "../../plugin/shared/links.ts";
import { copyShareLink } from "../lib/links.ts";
import { Icon } from "./Icon.tsx";

// `acct`: whose it is, when it's someone else's. `words`: beside buttons that have theirs.
export function CopyLink({ kind, id, acct = null, className = "icon-btn", words = false }: { kind: LinkKind; id: string; acct?: string | null; className?: string; words?: boolean }) {
  return (
    <button className={className} type="button" aria-label="Copy link" title={words ? undefined : "Copy link"} onClick={() => void copyShareLink(kind, id, { acct })}>
      <Icon name="link" />
      {words ? "Copy link" : null}
    </button>
  );
}
