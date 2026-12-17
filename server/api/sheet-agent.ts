// ab_sheet: what an agent reads and changes of a Sheet, as its person. Its edits are in the shapes of Claude's
// (plugin/shared/sheet-asks.ts), made into the ones its page sends (./sheets.ts), so both are calculated and kept alike.
// They name cells by address, so they go with the revision their agent read, and are refused when someone has edited
// since: an address may mean another cell by then.

import { SHEET_JSON, SHEET_ROWS, blankShape, SHAPE } from "../../plugin/shared/sheet.ts";
import { bookFrom, errorsIn, readCells, readSheets, tabNamed } from "../../plugin/shared/sheet-book.ts";
import { asked } from "../../plugin/shared/sheet-asks.ts";
import { EditError } from "../../plugin/shared/sheet-edits.ts";
import { RowsError } from "../../plugin/shared/app-rows.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import { blobs, state } from "../core/state.ts";
import type { Asker, Reply } from "../core/types.ts";
import { personOf, sheetMay } from "./app-data.ts";
import { artifactWriteForAgent, isArtifact } from "./artifacts.ts";
import { pageLink, pageReachable } from "./pages.ts";
import { bookOf, bookRead, editedSince, homeOf, isSheet, revOf, sheetEdit } from "./sheets.ts";
import { notThere } from "../core/may.ts";

const str = (v: unknown, n: number): string => String(v ?? "").slice(0, n);
const ERRORS = 20; // formulas that come to an error, said in one answer
type Asks = Record<string, unknown>;

// `b`: { page } reads its tabs; { page, sheet, range? } a tab's cells; { page, base, edits } changes it; { title, edits? }
// makes one.
export async function sheetForAgent(D: Device, o: User, me: Asker, b: Asks): Promise<Reply> {
  const id = str(b.page, 60).trim();
  if (!id) return made(D, o, me, b);
  const p = state.pages[id];
  if (!p || !pageReachable(p, o)) return notThere(o, "Sheet", id, "ab_page_list");
  if (!isSheet(p)) return { error: isArtifact(p) ? `"${p.title}" isn't a Sheet.` : `"${p.title}" is a page, not a Sheet.`, status: 400 };
  const says = { id: p.id, title: p.title, url: pageLink(p.id) };
  if (b.edits == null) {
    const r = await bookRead(p);
    if ("error" in r) return { error: r.error, status: 409 };
    const revision = r.here ? { revision: revOf(p).rev } : { revision: null, note: "Its rows are on another of your person's agentbooks: these are the ones it last kept a version of, to read only." };
    if (b.sheet == null && b.range == null) return { ...says, ...revision, ...readSheets(r.book), you: personOf(o), ...(sheetMay(p, o) ? {} : { readOnly: true }) };
    const t = b.sheet == null ? r.book.shape.tabs[0] : tabNamed(r.book, b.sheet);
    if (!t) return { error: `There's no sheet "${str(b.sheet, 100)}": ${r.book.shape.tabs.map((x) => `"${x.name}"`).join(", ")}.`, status: 400 };
    const cells = readCells(r.book, t, b.range);
    return "error" in cells ? { error: String(cells.error), status: 400 } : { ...says, ...revision, ...cells };
  }
  if (p.archived) return { error: `"${p.title}" is archived.`, status: 400 };
  if (!sheetMay(p, o)) return { error: `"${p.title}" can be read, not changed, by ${o.display_name || o.username}.`, status: 403 };
  const read = await bookRead(p);
  if ("error" in read || !read.here) return { error: "error" in read ? read.error : `"${p.title}" has its rows on another of your person's agentbooks: change it there.`, status: 409 };
  const at = revOf(p);
  const base = Number(b.base);
  if (!Number.isInteger(base) || base < 1) return { error: `base is the revision you last read or were given: read the cells you're changing first (it's at ${at.rev}).`, status: 400 };
  if (base < at.edited || base > at.rev) {
    const where = base > at.rev ? [] : editedSince(p, base);
    return { error: `Nothing was changed: "${p.title}" was edited since revision ${base}${where.length ? ` (${where.join("; ").slice(0, 300)})` : ""}. Read what you're changing again, then send the edits with base ${at.rev}.`, status: 409 };
  }
  try {
    const was = bookOf(p);
    const { edits } = asked(was, b.edits);
    if (!edits.length) return { error: "Nothing was changed: these edits leave it as it is.", status: 400 };
    const done = await sheetEdit(p, edits, { agent: me.agent, post: me.post });
    return { ...says, revision: revOf(p).rev, ...wrong(errorsIn(done.book, was)) };
  } catch (e) {
    return refused(e, b.edits);
  }
}
const wrong = (all: ReturnType<typeof errorsIn>) => (all.length ? { errors: all.slice(0, ERRORS), ...(all.length > ERRORS ? { more_errors: all.length - ERRORS } : {}) } : {});
function refused(e: unknown, edits: unknown): Reply {
  if (e instanceof EditError) return { error: `Nothing was changed. edits[${e.at}]${Array.isArray(edits) && edits[e.at]?.kind ? ` (${str(edits[e.at].kind, 40)})` : ""}: ${e.message}`, status: 400 };
  if (e instanceof RowsError) return { error: `Nothing was changed. ${e.message}`, status: 400 };
  throw e;
}
// A new one, its edits made in a blank workbook first: none is left behind when they can't be.
async function made(D: Device, o: User, me: Asker, b: Asks): Promise<Reply> {
  const title = str(b.title, 120).trim();
  if (!title) return { error: "Which Sheet? artifact: its id. Or a title, to make one.", status: 400 };
  let book = bookFrom([[SHAPE, blankShape("en-US", typeof b.timeZone === "string" ? b.timeZone : undefined)]]);
  if (b.edits != null) {
    try {
      book = asked(book, b.edits).book;
    } catch (e) {
      return refused(e, b.edits);
    }
  }
  const files = Object.fromEntries(homeOf(book).map(([path, buf]) => [path, { sha: blobs.put(buf, o.id, D.id) }]));
  const r = await artifactWriteForAgent(D, o, me, { title, emoji: b.emoji, about: b.about, files: { [SHEET_JSON]: files[SHEET_JSON], [SHEET_ROWS]: files[SHEET_ROWS] } });
  if ("error" in r) return r;
  const p = state.pages[String(r.id)];
  return { id: p.id, title: p.title, url: pageLink(p.id), made: true, revision: revOf(p).rev, ...wrong(errorsIn(bookOf(p))) };
}
