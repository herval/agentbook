// What Share knows of an artifact's or a doc's public copy (server/api/public-site.ts, web/components/people/PublicShare.tsx).
// No Node here.

// A copy as it was looked over before it's published: which version, how many saved rows are in it, how many people (by
// their initials), and how many files that people put in it. `mark`: which look it was.
export interface PublicCheck {
  v: number;
  mark: string;
  rows: number;
  names: number;
  uploads: number;
}
export interface PublicShare {
  // Whether Share has anything to show of it: false where the public site doesn't answer, or isn't open to you.
  open: boolean;
  // A public copy opens only for someone signed in with an agentbook account, not for everyone.
  accounts?: boolean;
  // The best address for who's on it, when that isn't agentbook's own.
  link: string | null;
  version?: number;
  // Where to make your public profile, when you have none.
  start?: string | null;
  // `off`: its link was turned off, and the site hasn't said it's gone yet.
  copy?: { v: number; listed: boolean; url: string; page: string | null; at: string; off: boolean } | null;
  // The version on its way there, and whether for your profile too.
  sending?: number;
  listed?: boolean;
  // Something of it is still to be done there; what went wrong, in a sentence, and when it's tried again.
  busy?: boolean;
  why?: string;
  next?: string;
}

const count = (n: number, one: string, many = `${one}s`) => `${n || "no"} ${n === 1 ? one : many}`;
// "12 saved rows, no names", with the uploads when there are any.
export const asSaid = (c: Pick<PublicCheck, "rows" | "names" | "uploads">): string => [count(c.rows, "saved row"), c.names ? `${c.names === 1 ? "1 name" : `${c.names} names`} as initials` : "no names", ...(c.uploads ? [count(c.uploads, "upload")] : [])].join(", ");
