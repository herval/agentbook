// The links this server gives out: to agents, in what they're told and what their tools answer, so in what they go on to
// write (a pull request, a message to someone). On an account they're the relay's (`<relay>/open#<kind>/<acct>/<id>`,
// plugin/shared/links.ts), which open at whoever clicks them's own agentbook and never name this one's address. Without
// an account there's no relay to go through, so they're this page's.

import { hostOk } from "../../plugin/shared/hosts.ts";
import { contentLink, placeOf, sameRelayOrigin, threadLinksIn, validContentId, type LinkKind, type ThreadLink } from "../../plugin/shared/links.ts";
import { ACCOUNT, PUBLIC_URL, SIGNIN_RELAY } from "../config.ts";

export function linkTo(kind: LinkKind, id: string): string {
  if (ACCOUNT && SIGNIN_RELAY && validContentId(id)) return contentLink(SIGNIN_RELAY, { kind, acct: ACCOUNT.account, id });
  return `${PUBLIC_URL}/${placeOf(kind, id)}`;
}

// The links in a text to this agentbook's threads: the relay's, for its account, or an address on its own page. Not one
// for someone else's agentbook, whose threads aren't here.
export const threadsLinked = (text: string | null | undefined): ThreadLink[] =>
  threadLinksIn(text).filter((l) => (l.acct ? !!ACCOUNT && l.acct === ACCOUNT.account && !!SIGNIN_RELAY && sameRelayOrigin(l.url, SIGNIN_RELAY) : hostOk(new URL(l.url).host, [PUBLIC_URL])));
