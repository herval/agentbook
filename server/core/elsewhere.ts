// What ./api/people-spaces.ts says, for the routes that load before it: someone on another agentbook put in a group,
// task, page or note of yours is asked first; an agent's page tools reach the pages elsewhere its person contributes
// to. Until it's loaded, nobody is elsewhere.
import type { User } from "../accounts.ts";
import type { Viewer } from "./http.ts";
import type { Asker } from "./types.ts";
import type { Role } from "../../plugin/shared/roles.ts";

type Answer = Record<string, unknown> & { error?: string; status?: number };
export const elsewhere = {
  // Whether someone's account is on another agentbook.
  remote: (_uid: string): boolean => false,
  // Someone put in (`remove`: taken out of) `space` (group:<id>, task:<id>, page:<id>, note:<id>), named `name`, with
  // the `role` picked for them on a page or a doc: what to answer instead of doing it (they're asked, or the ask is taken
  // back, or why not), or null for someone here, and for someone there who's on it already.
  ask: (_space: string, _name: string, _uid: string, _remove: boolean, _role?: Role): Answer | null => null,
  pages: (_o: User): Record<string, unknown>[] => [],
  readPage: async (_o: User, _id: string): Promise<Answer | null> => null,
  writePage: (_o: User, _me: Asker, _b: Record<string, unknown>): Answer | null => null,
  // The pages elsewhere a person's words name to an agent of theirs ("@alice/ledger"): it's on each from then on.
  named: (_req: Viewer, _text: string, _agent: string): void => {},
};
// Whether a page id an agent gives names one elsewhere: "@alice/ledger".
export const isElsewhere = (id: unknown) => typeof id === "string" && id.startsWith("@");
