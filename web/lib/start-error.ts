// Why Claude Code wouldn't start, wake or resume a session, read from what it said: a folder it doesn't trust, or Full
// access nobody accepted yet. The box that shows it, with the button that puts it right, is StartError
// (components/StartError.tsx).
import { unaccepted } from "../../plugin/shared/full-access.ts";

// The folder Claude Code says it doesn't trust, or null.
export const untrustedIn = (error: string | null | undefined) => /Workspace not trusted\. Run `claude` in (.+?) once and accept/.exec(error || "")?.[1] || null;
// Whether it's one of the two that a button on the page puts right.
export const refusedStart = (error: string | null | undefined) => !!untrustedIn(error) || unaccepted(error);
// The same in a line, for a toast: Claude Code's own words send you to a terminal.
export function errorLine(error: string): string {
  const dir = untrustedIn(error);
  if (dir) return `Claude Code doesn't trust ${dir.split("/").filter(Boolean).pop() || dir}.`;
  return unaccepted(error) ? "Full access isn't accepted yet." : error;
}
