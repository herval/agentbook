// Who saw a thing when things were public or private: public to its owner's contacts, or only its owner's and the people
// on it. Nothing is either any more: whoever sees a thing is on it, or on something it's in (server/policy.ts). The levels
// are still read where an older record or machine says one, and none of them shows a thing to anybody; the one that counts
// is a thread made Private on a shared machine (server/api/machines.ts), which stays its owner's.
// Before there were two there was "followers", each of them someone its owner had said yes to: it reads as public.
// Nothing stored is rewritten, as a thread's level lives on its machine too.

import type { Visibility } from "./types.ts";

export const LEVELS: Visibility[] = ["private", "public"];
export const isLevel = (v: unknown): v is Visibility => (LEVELS as readonly unknown[]).includes(v);
// A stored level as it reads now, or null when it isn't one.
export const storedLevel = (v: unknown): Visibility | null => (v === "followers" ? "public" : isLevel(v) ? v : null);
// A level from what someone sent or what's stored, or `fallback` when it isn't one.
export const levelOf = (v: unknown, fallback: Visibility = "private"): Visibility => storedLevel(v) ?? fallback;
