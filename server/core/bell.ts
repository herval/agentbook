// More lines for a person's bell (api/views.ts's addedFor), from parts that keep their own: someone elsewhere naming
// you in what they publish (api/people-things.ts), asking you into something of theirs (api/people-spaces.ts). Each
// source gives its lines since `since`, as addedFor's are; an ask still waiting for your answer, since `cleared`
// (when you last cleared them all) however old it is.
//
// `needs`: it's on Needs you, until you answer it, open it or dismiss it: someone asks you something, names you or
// comments on your thread (addedFor's NEEDS_KINDS; false from a source when it's been seen to, as a comment you
// answered). `space`: the group, task, page or note an ask is into (group:<id>), to answer it there. `quote`: what
// they wrote (a comment).
//
// Two kinds aren't something someone else did: something of yours that's new to a contact (api/sees.ts), and a task whose
// day is here, or that a lead gave you (api/task-days.ts; `mine`: it's yours to do).
import type { User } from "../accounts.ts";

export interface BellExtra {
  kind: string;
  id: string;
  title: string;
  emoji: string | null;
  by: string | null;
  at: string;
  text?: string;
  link?: string;
  needs?: boolean;
  space?: string;
  quote?: string;
  mine?: boolean;
  // What's new to a contact, when it's more than one thing (api/sees.ts): the newest threads and docs, and how many
  // there are.
  items?: { kind: string; id: string; title: string }[];
  count?: number;
}
export const bellSources: ((u: User, since: number, cleared: number) => BellExtra[])[] = [];
