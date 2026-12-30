// What other routes ask of the public site (./public-site.ts), which itself needs those routes: it says these as it loads.

import type { Question } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import type { Asker, Reply } from "../core/types.ts";
import type { SealedRow } from "../storage/public-site.ts";

type No = { error: string; status: number };
interface SiteHooks {
  // An agent asks to publish an artifact of its person's: the card, or why not.
  askToPublish: (o: User, me: Asker, id: string) => Promise<Reply>;
  // The person answered a question: null, or why what it asked to publish can't go.
  publishAnswered: (user: string, post: string, q: Question, value: string | null) => Promise<No | null>;
  // Someone's account here is deleted.
  forgetPublic: (uid: string) => void;
  // The copy a contact left there of an artifact, by what their record says of it.
  theirCopy: (copy: unknown) => Promise<{ html: string; at: string } | null>;
  // The sealed copies kept here, their keys opened, for another hub of yours; and what one that had them sends.
  sealedRows: () => SealedRow[];
  takeSealed: (rows: SealedRow[]) => void;
}
export const onSite = {} as SiteHooks;
