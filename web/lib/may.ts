// What you may do with a thing of someone's, from its own row: everything with one you made, else what your role on it
// lets you (plugin/shared/roles.ts), or nothing more than seeing it. The server checks the same (server/core/may.ts): this
// is what decides which buttons there are.
import { atLeast } from "../../plugin/shared/roles.ts";
import type { May, Role } from "../../plugin/shared/roles.ts";

type Has = { mine?: boolean; role?: Role | null } | null | undefined;
export const mayOn = (x: Has): May | null => (!x ? null : x.mine !== false ? "manage" : x.role || null);
export const canEdit = (x: Has): boolean => atLeast(mayOn(x), "edit");
export const isOwner = (x: Has): boolean => atLeast(mayOn(x), "own");
