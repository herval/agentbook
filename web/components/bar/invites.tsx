// What someone else asks you, names you in, says on your thread or put you in, on Needs you (bell.ts's `invites`): an
// ask to be your contact, an invitation into a group, task, page or note of theirs on another agentbook, a thread of
// theirs that names you (@you), something of yours a contact sees since ("Now visible to @alice through Beta test"), a message held for you on an archived thread of yours (one that isn't archived is on
// Needs you as its thread, with their card), or a group, task, page or thread of theirs here they put you in. Each says who and what, opens
// where it is, and goes once you answer it (Accept or Decline, for an ask), open it, or dismiss it. Dismissing an ask
// leaves it waiting where it was asked (their profile, your Contacts), off Needs you.
import { post } from "../../lib/api.ts";
import { go, groupHref, pageHref, personHref, taskHref, theirThingHref, threadHref } from "../../lib/route.ts";
import { SCREEN_NAME, SHARED_SCREEN } from "../../lib/shared.ts";
import { toast } from "../../lib/toast.ts";
import type { SharedRow } from "../../../plugin/shared/api.ts";
import { addedKey, dismiss } from "./bell.ts";
import type { BellLine } from "./bell.ts";
import { ROLE_WORDS } from "../../../plugin/shared/roles.ts";

const enc = encodeURIComponent;
// What they did, in words, by the line's kind (an ask into something of theirs says which kind of thing).
const DID: Record<string, string> = { "contact-ask": "invited you to be their contact", mention: "named you in a thread", comment: "wrote on your thread" };
const SPACE_WORDS: Record<string, string> = { group: "group", task: "task", page: "page", note: "doc", thread: "thread" };

// Whether it waits for a yes or a no: an ask to be your contact, or into something of theirs.
export const isAsk = (x: BellLine) => x.kind === "contact-ask" || (x.kind === "space" && !!x.space);

// Who did what, under its title: "@alice invited you to their group".
export function inviteWhat(x: BellLine): string {
  if (x.kind === "sees") return x.text || "";
  const by = x.by ? `@${x.by}` : "Someone";
  const as = x.role ? ` as ${ROLE_WORDS[x.role]}` : "";
  if (x.kind === "space") return `${by} invited you to their ${SPACE_WORDS[(x.space || "").split(":")[0]] || "space"}${as}`;
  if (SPACE_WORDS[x.kind]) return `${by} added you to their ${SPACE_WORDS[x.kind]}${as}`;
  return `${by} ${DID[x.kind] || "asks you"}`;
}
// What it says under that, if anything: the note an ask to be your contact came with, or the comment.
export const inviteNote = (x: BellLine) => (x.kind === "comment" ? x.quote || "" : x.kind === "contact-ask" && x.text ? x.text : "");

// Where it is: what they put you in, the thread that names you, or their profile (where an ask is answered too).
export function inviteHref(x: BellLine): string {
  if (x.kind === "task") return taskHref(x.id);
  if (x.kind === "group") return groupHref(x.id);
  if (x.kind === "page") return pageHref(x.id);
  if (x.kind === "thread") return threadHref(x.id);
  return x.link || (x.by ? personHref(x.by) : "#/people");
}

// Off Needs you, for you on every device.
export const dismissInvite = (x: BellLine) => dismiss(addedKey(x), x.at);
// Opening one that isn't an ask is reading it: it leaves Needs you.
export function openedInvite(x: BellLine) {
  if (!isAsk(x)) void dismissInvite(x);
}

// Yes or no to an ask, said where it was asked; then it's off Needs you.
export async function answerInvite(x: BellLine, yes: boolean): Promise<boolean> {
  if (!x.by) return false;
  let r;
  if (x.kind === "contact-ask") r = await post(`/api/people/${enc(x.by)}/contact`, { act: yes ? "yes" : "no" });
  else {
    const m = /^(group|task|page|note):(.+)$/.exec(x.space || "");
    if (!m) return false;
    r = await post(`/api/people/${enc(x.by)}/spaces/${m[1]}/${enc(m[2])}`, { yes });
  }
  if (!r.ok) return false;
  void dismissInvite(x);
  const at = /^(group|task|page|note):(.+)$/.exec(x.kind === "contact-ask" ? "" : x.space || "");
  if (!yes) toast("Declined.");
  else if (!at) toast(`You and @${x.by} are contacts now.`);
  else toast(`"${x.title}" is in ${SCREEN_NAME[SHARED_SCREEN[at[1] as SharedRow["kind"]]]} now.`, { label: "Open", run: () => go(theirThingHref(x.by!, at[2])) });
  return true;
}

// Accept and Decline for an ask; Open for the rest. `done`: after either, or after Open.
export function InviteActs({ x, done, size = "" }: { x: BellLine; done?: () => void; size?: string }) {
  const sz = size ? ` ${size}` : "";
  if (isAsk(x))
    return (
      <>
        <button className={`btn btn--dark${sz}`} type="button" onClick={() => void answerInvite(x, true).then((ok) => ok && done?.())}>
          Accept
        </button>
        <button className={`btn btn--line${sz}`} type="button" onClick={() => void answerInvite(x, false).then((ok) => ok && done?.())}>
          Decline
        </button>
      </>
    );
  return (
    <a
      className={`btn btn--dark${sz}`}
      href={inviteHref(x)}
      onClick={() => {
        openedInvite(x);
        done?.();
      }}
    >
      Open
    </a>
  );
}
