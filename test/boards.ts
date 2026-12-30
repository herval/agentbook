#!/usr/bin/env node
// Whiteboards (plugin/shared/board.ts, design/whiteboard.md), without a browser: what an element may say, edits and undoing
// them, what's said another way in the editor (web/board/rows.ts), one brought in from claude.ai and from Open Artifacts'
// files; then on a server: made, served, edited, kept in versions, put back, found by its words, taken home, and read,
// changed and looked at by agents. test/boards-ui.ts has it in a browser, and the editor's own tests are @open-relics/react's.
// Run: node test/boards.ts   (the agents' look needs Chrome: AGENTBOOK_CHROME=<path> if it isn't where it usually is)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { ELEMENTS_MAX, META, PAGES, POINTS_MAX, applyBoard, boardFrom, boardProblem, boardSays, boardWords, elementFrom, linesIn, nextId, pageOf, pagesOf, plain, problemWith, stacked } from "../plugin/shared/board.ts";
import type { Board, BoardEdit } from "../plugin/shared/board.ts";
import { GONE } from "../plugin/shared/app-rows.ts";
import { bringIn } from "../plugin/shared/canvas.ts";
import { unzip } from "../plugin/shared/unzip.ts";
import { claudeBoard, readsBoard } from "../plugin/cli/claude-board.ts";
import { dataRead } from "../plugin/cli/claude-data.ts";
import bring from "../plugin/cli/tools/artifact.ts";
import writeTool from "../plugin/cli/tools/artifact-write.ts";
import dataTool from "../plugin/cli/tools/artifact-data.ts";
import guide from "../plugin/cli/tools/artifact-guide.ts";
import artifactCheck from "../plugin/cli/tools/artifact-check.ts";
import pageRead from "../plugin/cli/tools/page-read.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { chromePath } from "../plugin/cli/artifact-look.ts";
import { sha256 } from "../plugin/shared/hash.ts";
import { ORDER, boardFiles, boardRows, inBase64, png } from "./board-sample.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { isUuid } from "../plugin/shared/ids.ts";
import { idIn } from "./harness-ids.ts";

// These are a browser's, whose types aren't this file's (tsconfig.json).
const frame = (name: string) => import(`../web/${name}.ts`);
const [{ editsFrom, forEditor }, { checked }] = await Promise.all(["board/rows", "board/check"].map(frame));

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------- the format ----------
const sample = (): Board => boardFrom([[META, { v: 1, title: "Kayak orders", order: ORDER }], ...Object.entries(boardRows())]);
check(Object.entries(boardRows()).every(([p, d]) => p === PAGES || !problemWith(p.slice(9), d)), "every element of the sample may be on a board", Object.entries(boardRows()).map(([p, d]) => p !== PAGES && problemWith(p.slice(9), d)).filter(Boolean));
const at = { x: 0, y: 0, w: 100, h: 60 };
const wrong: [string, unknown, RegExp][] = [
  ["a type there isn't", { type: "circle", ...at }, /type is one of shape, note, text, container, arrow, table, image, stroke, not "circle"/],
  ["a field there isn't, with the ones there are", { type: "shape", ...at, label: "x" }, /"label" isn't a field of a shape \(kind, x, y/],
  ["a place that's no number", { type: "shape", x: "0", y: 0, w: 9, h: 9 }, /x is a number/],
  ["no size", { type: "shape", x: 0, y: 0 }, /w is a number/],
  ["a size out of bounds", { type: "shape", ...at, w: 9000 }, /w is 8 to 8000; that's 9000/],
  ["a kind there isn't", { type: "shape", ...at, kind: "star" }, /kind is rect, rounded/],
  ["a color there isn't", { type: "shape", ...at, color: "mauve" }, /color is yellow.*that's "mauve"/],
  ["words too long", { type: "text", x: 0, y: 0, text: "x".repeat(4001) }, /text holds up to 4000 characters/],
  ["an arrow to nothing", { type: "arrow", from: "e1" }, /to is an element's id, or a place/],
  ["one to where it's from", { type: "arrow", from: "e1", to: "e1" }, /from one element to another/],
  ["a picture from the web", { type: "image", ...at, src: "https://example.com/a.png" }, /src is the path of a picture's file/],
  ["a crop out of bounds", { type: "image", ...at, src: "/_blob/abc", crop: { zoom: 0.5 } }, /crop is \{ zoom: 1 to 50/],
  ["a pen line with half a point", { type: "stroke", x: 0, y: 0, points: [0, 0, 5] }, /points is \[x0, y0/],
  ["one too long", { type: "stroke", x: 0, y: 0, points: Array(2 * POINTS_MAX + 2).fill(1) }, /up to 4,000 points/],
  ["a cell in a column there isn't", { type: "table", x: 0, y: 0, cols: { c1: { at: 1 } }, rows: { r1: { at: 1, c2: "x" } } }, /row r1 has a cell in "c2"/],
];
for (const [label, d, re] of wrong) check(re.test(problemWith("e1", d) || ""), `refused, with why: ${label}`, problemWith("e1", d));
check(!problemWith("e1", { type: "timer", seconds: "x", anything: 1 }) && /can't be an element's id/.test(problemWith("a b", {}) || ""), "one of a type that isn't drawn yet is left alone");
const loose = elementFrom("e1", { type: "shape", x: 1, y: 2, kind: "star", color: "javascript:1", size: 4000, text: 5 }) as Json;
check(loose.kind === "rounded" && loose.color === "green" && loose.size === 400 && loose.w === 180 && loose.text === "" && elementFrom("e1", { type: "shape" }) === null, "what came from elsewhere is drawn as well as it can be", loose);
check(same(linesIn("- **Cart** and `x`\n2. see [a](https://b.co/c)")[0].runs.map((r) => [r.text, !!r.bold, !!r.code]), [["Cart", true, false], [" and ", false, false], ["x", false, true]]) && plain("- **Cart**\n2. [a](https://b.co)") === "• Cart\n2. a" && !linesIn("[a](javascript:alert(1))")[0].runs.some((r) => r.link), "marks in its words, and a link only to the web, a page or mail");
{
  const b = { ...sample(), elements: new Map([...sample().elements, ["e20", { type: "container", ...at }], ["e21", { type: "shape", ...at }]] as [string, Json][]) };
  b.meta = { ...b.meta, order: ["e1", "e3", "gone", "e2"] };
  check(same(stacked(b).slice(0, 4), ["e1", "e20", "e3", "e2"]) && stacked(b).at(-1) === "e21", "what its order doesn't name goes on top, and a section behind", stacked(b));
  check(same(pagesOf(b).map((p) => p.name), ["Order", "Returns"]) && pageOf(b, "e13") === "p2" && pageOf(b, "e6") === "p1", "its pages, and which one an element is on");
  b.pages = { pages: { p1: { name: "Order", at: 1 }, p2: { gone: true }, p3: { name: "Early", at: 0 } } };
  check(same(pagesOf(b).map((p) => p.id), ["p3", "p1"]) && pageOf(b, "e13") === null, "a page that was deleted has nothing on it");
}
{
  // Pictures and pen lines.
  const pic = elementFrom("e1", { type: "image", x: 0, y: 0, src: "/_blob/abc.png", alt: "The\nshop", crop: { zoom: 2, x: 0 }, turn: 90 }) as Json;
  check(pic.type === "image" && pic.w === 320 && pic.h === 200 && pic.alt === "The shop" && same(pic.crop, { zoom: 2, x: 0, y: 0.5 }) && pic.turn === 90, "a picture fills its box, closer where it says", pic);
  check([{ src: "https://example.com/a.png" }, { src: "javascript:1" }, { sketch: "…" }, {}].every((d) => elementFrom("e1", { type: "image", x: 0, y: 0, ...d })?.type === "other"), "one from anywhere but its files is a box with its name");
  const line = { type: "stroke", x: 100, y: 100, points: [0, 0, 100, 0, 100, 50], width: 10 };
  const s = elementFrom("e2", line) as Json;
  check(same([s.x, s.y, s.w, s.h], [95, 95, 110, 60]) && same(s.points[2], [200, 150]) && !problemWith("e2", line), "a pen line's box goes round all of it", s);
  const rows = new Map<string, Json>([["elements/e1", { type: "shape", ...at, w: 400, h: 300 }], ["elements/e2", line], ["elements/e3", { type: "image", x: 0, y: 400, w: 100, h: 40, src: "/_blob/abc", turn: 90 }]]);
  const off = checked(rows, (src: string) => (src === "/_blob/abc" ? { w: 100, h: 100 } : null)).lines.join("\n");
  check(/e3:? .*cuts off 60% of the picture\. Make h 100, or w 40\./.test(off) && /isn't on this whiteboard/.test(checked(rows, () => "lost").lines.join()), "a look says what of a picture is cut off, and which isn't there", off);
  check(!boardProblem('{"v":1}') && /isn't JSON/.test(boardProblem("{") || ""), "its board.json is checked, whatever files are beside it");
}
check(nextId(["e1", "e12", "e3.abcd"]) === "e13" && /^e13\.[a-z0-9]{4}$/.test(nextId(["e12"], true)), "a new element's id is the next one, its own when made by hand");
check(/Order|How an order goes/.test(boardWords(sample())) && boardWords(sample()).indexOf("Back in a box") > boardWords(sample()).indexOf("Blue"), "its words, page by page", boardWords(sample()).slice(0, 200));
check(/isn't JSON/.test((boardSays("{") as Json).error) && /order is a list/.test((boardSays('{"order":"e1"}') as Json).error), "what's wrong with a board.json is said");

// ---------- edits ----------
const sorted = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
const all = (b: Board) => JSON.stringify([stacked(b), b.pages, sorted(Object.fromEntries(b.elements))]);
const edits: BoardEdit[] = [
  { set: "elements/e3", data: { text: "Basket", locked: true, h: GONE as never } },
  { set: "elements/e9", data: { rows: { r2: GONE as never, r4: { at: 4, c1: "Green" } } } },
  { put: "elements/e30", data: { type: "note", ...at, text: "New" } },
  { remove: "elements/e4" },
  { stack: "back", ids: ["e8"] },
];
const badly = (e: unknown): string => {
  try {
    applyBoard(sample(), e);
  } catch (x) {
    return (x as Error).message;
  }
  return "";
};
check(/h is a number/.test(badly(edits)), "an edit that leaves one wrong is refused");
(edits[0] as { data: Json }).data = { text: "Basket", locked: true, color: GONE };
const done = applyBoard(sample(), edits);
const e3 = done.board.elements.get("e3")!;
check(e3.text === "Basket" && e3.x === 24 && !("color" in e3) && same(Object.keys((done.board.elements.get("e9") as Json).rows), ["r1", "r3", "r4"]) && !done.board.elements.has("e4") && done.board.elements.has("e30") && stacked(done.board)[0] === "e8", "some fields changed, one taken out, a row of a table, one added, one taken off, one sent to the back", e3);
check(all(applyBoard(done.board, done.back).board) === all(sample()), "and all of it undone", all(applyBoard(done.board, done.back).board));
{
  // What's made by hand isn't in the order its row has (stacked), so putting an order back has to say where all of them were.
  const four = (order: string[]) => boardFrom([[META, { v: 1, title: "", order }], ...["e1", "e2", "e3", "e4"].map((id): [string, Json] => [`elements/${id}`, { type: id === "e4" ? "container" : "shape", ...at }])]);
  const orders = [[], ["e3"], ["e3", "e1"], ["gone", "e2", "gone2", "e1"], ["e4", "e1", "e2", "e3"], ["e3", "e2", "e1", "e4"]];
  const lists: Record<string, BoardEdit[]> = {
    "one to the front": [{ stack: "front", ids: ["e1"] }],
    "one to the back": [{ stack: "back", ids: ["e3"] }],
    "two to the front": [{ stack: "front", ids: ["e2", "e1"] }],
    "two to the back": [{ stack: "back", ids: ["e2", "e3"] }],
    "one, then another": [{ stack: "front", ids: ["e1"] }, { stack: "back", ids: ["e2"] }],
    "with one added, one changed and one taken off": [{ put: "elements/e9", data: { type: "note", ...at } }, { stack: "front", ids: ["e1", "e9"] }, { set: "elements/e3", data: { text: "Three" } }, { remove: "elements/e2" }],
    "after one is taken off": [{ remove: "elements/e2" }, { stack: "back", ids: ["e3"] }, { put: "elements/e10", data: { type: "container", ...at } }],
  };
  const step = (b: Board, list: BoardEdit[]) => (list.length ? applyBoard(b, list) : { board: b, back: [] });
  const off: string[] = [];
  for (const [name, list] of Object.entries(lists))
    for (const order of orders) {
      const was = four(order);
      const went = applyBoard(was, list);
      if (!went.back.length) continue;
      const undone = step(went.board, went.back);
      const redone = step(undone.board, undone.back);
      const again = step(redone.board, redone.back);
      if (all(undone.board) !== all(was) || all(redone.board) !== all(went.board) || all(again.board) !== all(was)) off.push(`${name}, from [${order}]: ${stacked(was)} -> ${stacked(went.board)} -> ${stacked(undone.board)} -> ${stacked(redone.board)} -> ${stacked(again.board)}`);
    }
  check(!off.length, "what's brought to the front or sent to the back goes back to where it was, and forth, whatever its order names", off.join("\n      "));
  const front = applyBoard(four([]), [{ stack: "front", ids: ["e1"] }]);
  const since = applyBoard(front.board, [{ put: "elements/e5", data: { type: "shape", ...at } }, { remove: "elements/e2" }]);
  const undone = step(since.board, front.back);
  check(same(stacked(undone.board), ["e4", "e1", "e3", "e5"]) && same(stacked(applyBoard(undone.board, since.back).board), ["e4", "e1", "e2", "e3"]), "with what somebody else added since on top, and what they took off back in its place once they undo that", [stacked(undone.board), stacked(applyBoard(undone.board, since.back).board)]);
  check([[], ["e4", "e1", "e2", "e3"]].every((order) => !applyBoard(four(order), [{ stack: "front", ids: ["e3"] }]).back.length && !applyBoard(four(order), [{ stack: "back", ids: ["e4"] }]).paths.length), "and one that's there already is no change");
  const odd = boardFrom([[META, { v: 1, title: "", order: [] }], ...["a", "b".repeat(50), "c"].map((id): [string, Json] => [`elements/${id}`, { type: "shape", ...at }])]);
  const moved = applyBoard(odd, [{ stack: "front", ids: ["a"] }]);
  check(all(step(moved.board, moved.back).board) === all(odd), "an imported one with a long name stays in its place too", stacked(step(moved.board, moved.back).board));
}
// A board from elsewhere has what no new element here may: a field and a type there aren't, a size out of bounds.
const THEIRS: Record<string, Json> = {
  e1: { type: "shape", ...at, text: "Shop", shadow: { blur: 4, x: 1 } },
  e2: { type: "frame", ...at, name: "Checkout" },
  e3: { type: "text", x: 0, y: 200, text: "Big", size: 900 },
  e4: { type: "arrow", from: "e1", to: "e2", curve: 3 },
};
const cameWith = (rows: Record<string, Json>): Board => boardFrom([[META, { v: 1, title: "", order: Object.keys(rows) }], ...Object.entries(rows).map(([id, d]): [string, Json] => [`elements/${id}`, d])]);
{
  const came = cameWith(THEIRS);
  const make = (b: Board, list: BoardEdit[], known = new Set<string>()): { board: Board; back: BoardEdit[]; why: string } => {
    try {
      return { ...applyBoard(b, list, known), why: "" };
    } catch (e) {
      return { board: b, back: [], why: (e as Error).message };
    }
  };
  const known = new Set<string>();
  const off = make(came, Object.keys(THEIRS).map((id) => ({ remove: `elements/${id}` })), known);
  const back = make(off.board, off.back, known);
  check(!off.board.elements.size && !back.why && all(back.board) === all(came), "what came from elsewhere, with what there isn't here, is put back as it was once it's taken off", back.why);
  const right = make(came, [{ set: "elements/e1", data: { shadow: GONE } }, { set: "elements/e3", data: { size: "m" } }], known);
  const wrongAgain = make(right.board, right.back, known);
  check(!right.why && !wrongAgain.why && all(wrongAgain.board) === all(came), "or once what's wrong with it is changed", wrongAgain.why);
  const copies = Object.entries({ e11: { ...THEIRS.e1, x: 24, y: 24, page: "p2" }, e12: { ...THEIRS.e2, x: 24, y: 24, page: "p2" }, e13: { ...THEIRS.e4, from: "e11", to: "e12" } }).map(([id, data]) => ({ put: `elements/${id}`, data }));
  const twice = make(came, copies);
  check(!twice.why && copies.every(({ put, data }) => same(twice.board.elements.get(put.slice(9)), data)), "it can be copied, with the arrow between", twice.why || [...twice.board.elements]);
  check(!make(off.board, copies, known).why && make(off.board, copies).why, "and pasted once it's gone, where it's known to have been", make(off.board, copies, known).why);
  const NEW: [string, Json, RegExp][] = [
    ["the same field, with something else in it", { ...THEIRS.e1, shadow: { blur: 5, x: 1 } }, /"shadow" isn't a field of a shape/],
    ["one like it with other words", { ...THEIRS.e1, text: "Sold" }, /"shadow" isn't a field of a shape/],
    ["one with more of what there isn't", { ...THEIRS.e2, glow: 1 }, /type is one of/],
    ["one like it at no place", { ...THEIRS.e1, x: "9" }, /"shadow" isn't a field of a shape/],
    ["one like it out of bounds", { ...THEIRS.e1, x: 2e6 }, /"shadow" isn't a field of a shape/],
    ["an arrow like theirs from nowhere", { ...THEIRS.e4, from: { id: "e1" } }, /"curve" isn't a field of an arrow/],
    ["one like it with more in its groups than names", { ...THEIRS.e1, groups: ["x".repeat(300_000)] }, /holds up to 200 KB/],
    ["one like it on no page", { ...THEIRS.e1, page: { id: "p1" } }, /"shadow" isn't a field of a shape/],
  ];
  const through = NEW.filter(([, data, re]) => !re.test(make(came, [{ put: "elements/e9", data }], known).why)).map(([label]) => label);
  check(!through.length, "but a new one is checked as ever, on a board that has such a one", through);
}
check(done.paths.length === 5 && applyBoard(sample(), [{ set: "elements/e3", data: { x: 24 } }]).paths.length === 0, "only what changed is said to have");
check(!applyBoard(done.board, [{ set: "elements/e4", data: { x: 9 } }]).board.elements.has("e4"), "one that was taken off while you moved it stays off");
check(/isn't on the board/.test(badly([{ put: "board/meta", data: {} }])) && /isn't on the board/.test(badly([{ put: "data/x", data: {} }])) && /3,000 elements/.test(badly(Array.from({ length: ELEMENTS_MAX }, (_, i) => ({ put: `elements/x${i}`, data: { type: "shape", ...at } })))), "nothing else can be written, nor more than it holds");

// ---------- in the editor's words ----------
// The rows a board has, those the editor shows for them, and what a change there comes to on the server.
const rowsOf = (b: Board) => new Map<string, Json>([[META, b.meta], ...(Object.keys(b.pages).length ? [[PAGES, b.pages] as [string, Json]] : []), ...[...b.elements].map(([id, d]): [string, Json] => [`elements/${id}`, d])]);
const inEditor = (b: Board): Record<string, Json> => forEditor(rowsOf(b));
const byEditor = (b: Board, change: Json, known?: Set<string>) => applyBoard(b, editsFrom(change, rowsOf(b), inEditor(b)), known).board;
const boardOf = (els: Record<string, Json>, order: string[] = Object.keys(els)): Board => boardFrom([[META, { v: 1, title: "", order }], ...Object.entries(els).map(([id, d]): [string, Json] => [`elements/${id}`, d])]);
{
  const b = boardOf({ e1: { type: "shape", ...at }, e2: { type: "image", x: 0, y: 100, src: "/_blob/abc" }, e3: { type: "container", ...at }, e4: { type: "note", ...at } }, ["e4", "gone", "e1"]);
  const shown = inEditor(b);
  check(same(shown[META].order, stacked(b)) && stacked(b).length === 4, "every element is in its order for the editor, where those that aren't named go behind", shown[META]);
  check(shown["elements/e1"].size === 15 && shown["elements/e2"].w === 320 && shown["elements/e2"].h === 200 && !("size" in b.elements.get("e1")!) && inEditor(b)["elements/e1"] === shown["elements/e1"], "and says the size it has here", shown);
  const more = byEditor(b, { "elements/e5": { put: { type: "shape", ...at, text: "New" } }, "elements/e6": { put: shown["elements/e2"] }, [META]: { set: { order: [...(shown[META].order as string[]), "e5", "e6"] } } });
  check(more.elements.get("e5")?.size === 16 && same(inEditor(more)["elements/e6"], shown["elements/e2"]) && same(stacked(more).slice(-2), ["e5", "e6"]), "a new one keeps the size it was made in there, on top", [...more.elements]);
  check(same(editsFrom({ "elements/e1": { set: { x: 9 } }, "elements/e4": null, [META]: { set: { order: ["e1", "e2"] } } }, rowsOf(b), shown), [{ set: "elements/e1", data: { x: 9 } }, { remove: "elements/e4" }, { order: ["e1", "e2"] }]), "a change is only what changed, and the order last");
}
{
  // What came from elsewhere, taken off and put back from what the editor had of it.
  const came = cameWith({ ...THEIRS, e5: { type: "shape", ...at, glow: 1 } });
  const known = new Set<string>();
  const [gone, had] = [byEditor(came, { "elements/e1": null, "elements/e4": null, "elements/e5": null }, known), inEditor(came)];
  const back = byEditor(gone, Object.fromEntries(["e1", "e4", "e5"].map((id) => [`elements/${id}`, { put: had[`elements/${id}`] }])), known);
  check(had["elements/e5"].size === 15 && gone.elements.size === 2 && same(Object.fromEntries([...back.elements].sort()), Object.fromEntries([...came.elements].sort())), "one that's wrong here is let back, as it was before the editor had it", [...back.elements]);
}
{
  // An arrow's own turns: from the middle of what it's nearer to here, and places on the board there.
  const b = boardOf({ e1: { type: "shape", ...at }, e2: { type: "shape", ...at, x: 400, y: 300 }, a1: { type: "arrow", from: "e1", to: "e2", bends: ["h", 40, -20], jog: 12 }, a2: { type: "arrow", from: "e1", to: [10, 700], bends: ["v", 100] } });
  const bends = (x: Board, id = "a1") => x.elements.get(id)!.bends;
  check(same(inEditor(b)["elements/a1"].bends, ["h", 90, 310]) && same(inEditor(b)["elements/a2"].bends, ["v", 130]), "an arrow turns at the same places in the editor", [inEditor(b)["elements/a1"].bends, inEditor(b)["elements/a2"].bends]);
  const bent = byEditor(b, { "elements/a1": { set: { bends: ["h", 200, 330] } } });
  check(same(bends(bent), ["h", 150, 0]) && same(inEditor(bent)["elements/a1"].bends, ["h", 200, 330]), "one that's pulled there is kept by what it's near to", bends(bent));
  const moved = byEditor(b, { "elements/e1": { set: { x: 100 } } });
  check(same(bends(moved), ["h", -60, -20]) && same(inEditor(moved)["elements/a1"].bends, ["h", 90, 310]) && same(bends(moved, "a2"), ["v", 100]), "and stays where it is as that is moved", [bends(moved), bends(moved, "a2")]);
  const straight = byEditor(b, { "elements/a1": { set: { bends: GONE } }, "elements/a2": { set: { to: "e2" } } }).elements;
  check(!("bends" in straight.get("a1")!) && straight.get("a1")!.jog === 12 && !("jog" in byEditor(b, { "elements/a1": { set: { fromSide: "top", from: [0, 0] } } }).elements.get("a1")!), "led elsewhere, it goes without the leg claude.ai gave it", [...straight]);
  const mark = { type: "stroke", x: 10, y: 10, points: [0, 0, 50, 0], brush: "highlighter", width: 20, on: ["e1", 40, 0, 10, 10] };
  const marked = boardOf({ e1: { type: "shape", ...at }, e2: mark });
  check(inEditor(marked)["elements/e2"].x === -30 && inEditor(boardOf({ e1: { type: "shape", ...at }, e2: { ...mark, x: 11 } }))["elements/e2"].x === 11, "a highlight goes along with what it marks, until it's moved itself");
}

// ---------- its rows, in the page ----------
{
  // The page's own (web/frame/rows.ts), with a server that has the board, and may refuse, or not be there.
  let there = cameWith({ e1: { type: "shape", ...at, text: "One" }, e2: { type: "shape", ...at, text: "Two" } });
  let rev = 1;
  const heard: Json[] = [];
  const wrong: Json[] = [];
  const lost: string[] = []; // answers that don't get back, though the change was made
  const made = new Set<string>();
  const theirs = (list: BoardEdit[]) => {
    const done = applyBoard(there, list);
    there = done.board;
    if (done.paths.length) rev++;
    return done.paths;
  };
  const call = async (op: string, a: Json) => {
    heard.push({ op, ...a });
    if (wrong.length) throw wrong.shift();
    const since = a.since as number;
    if (op === "board.edit" && !made.has(String(a.key))) theirs(a.edits as BoardEdit[]);
    made.add(String(a.key));
    if (lost.length) throw { code: "unavailable", message: lost.shift() };
    return { rev, rows: since < rev ? [...rowsOf(there)] : [], ids: { elements: [...there.elements.keys()] } };
  };
  const real = globalThis.fetch;
  Object.assign(globalThis, { window: { agentbookFrame: { call } }, fetch: async () => new Response(JSON.stringify({ rev, rows: [...rowsOf(there)] })) });
  const { Rows } = await frame("frame/rows");
  const rows = new Rows("board", META);
  await rows.open();
  Object.assign(globalThis, { fetch: real });
  delete (globalThis as Json).window;
  rows.again = 5;
  const said: string[] = [];
  const save = (list: BoardEdit[]) => rows.save(list, (m: string) => said.push(m)).then(() => "", (e: Error) => `${e.name}: ${e.message}`);
  const text = (id: string) => rows.now.get(`elements/${id}`)?.text;
  theirs([{ set: "elements/e2", data: { text: "Two, by Bea" } }, { put: "elements/e3", data: { type: "note", ...at, text: "Bea's" } }]);
  check((await save([{ set: "elements/e1", data: { text: "Uno" } }])) === "" && text("e1") === "Uno" && text("e2") === "Two, by Bea" && text("e3") === "Bea's" && there.elements.get("e1")?.text === "Uno", "a change is on the server, and what others did before it is here", [...rows.now]);
  wrong.push({ code: "invalid_argument", message: "Couldn't save: the whiteboard is full." });
  check((await save([{ set: "elements/e1", data: { text: "No" } }])) === "Refused: Couldn't save: the whiteboard is full." && text("e1") === "Uno" && !said.length, "one the server refuses says why");
  lost.push("agentbook can't be reached.");
  wrong.push({ code: "unavailable", message: "agentbook can't be reached." });
  heard.length = 0;
  check((await save([{ put: "elements/e4", data: { type: "note", ...at, text: "Once" } }])) === "" && text("e4") === "Once" && heard.length === 3 && new Set(heard.map((a) => a.key)).size === 1 && said.length === 2 && /offline/.test(said[0]), "one that doesn't get there, or whose answer doesn't, is sent again, and made once", [said, heard.length]);
  wrong.push({ code: "unavailable", message: "Couldn't save: the elements are on brick-3, which is offline." });
  check(/^Refused: .*brick-3/.test(await save([{ remove: "elements/e4" }])) && text("e4") === "Once", "but not where the server is, and what has the elements isn't");
  heard.length = 0;
  theirs([{ remove: "elements/e2" }]);
  rows.ask();
  rows.ask();
  await save([]);
  await sleep(20);
  check(heard.length === 1 && heard[0].op === "board.since" && !rows.now.has("elements/e2") && rows.now.has(META), "what others took off goes, asked for once however often it's said", heard);
}

// ---------- from claude.ai ----------
const LINK = "https://claude.ai/artifact/AbCdEfGhJkMnPqRsTuVwXy";
const SLUG = "11111111-2222-3333-4444-555555555555";
const A = "mcp__claude-artifacts__";
let n = 0;
const said = (name: string, input: object, texts: string[]) => {
  const id = `t${++n}`;
  return `${JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:00:00.000Z", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } })}\n${JSON.stringify({ type: "user", timestamp: "2026-12-01T10:00:01.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: texts.map((text) => ({ type: "text", text })) }] } })}`;
};
const tag = (body: string) => `<untrusted-document-5c1f2a9b0d3e>${body}</untrusted-document-5c1f2a9b0d3e>`;
const list = (collection: string, rows: [string, unknown][], { cursor, next = "" }: { cursor?: string; next?: string } = {}) =>
  said(`${A}db_list`, { slug: SLUG, collection, ...(cursor ? { cursor } : {}) }, ["<artifact-content-authored-by-others/>", JSON.stringify({ count: rows.length, nextCursor: next }), tag(`\n${rows.map(([id, data]) => JSON.stringify({ data, id, version: 1 })).join("\n")}\n`)]);
const found = said(`${A}get_artifact`, { slug: LINK }, [JSON.stringify({ slug: SLUG, title: "Kayak orders", url: LINK })]);
const elements = Object.entries(boardRows()).filter(([p]) => p !== PAGES).map(([p, d]): [string, unknown] => [p.slice(9), d]);
const boardList = list("board", [["meta", { v: 1, title: "Kayak orders", order: ORDER, agent: "notes" }], ["pages", boardRows()[PAGES]]]);
const whole = [found, boardList, list("elements", elements.slice(0, 6), { next: "c2" }), list("elements", elements.slice(6), { cursor: "c2" })];
const read = (record: string[]) => dataRead(record.join("\n"), LINK, () => null);
const half = claudeBoard(read(whole.slice(0, 3)), LINK) as { need: string[] };
check(readsBoard(read(whole.slice(0, 2))) && half.need.length === 1 && /collection "elements", limit 1000, cursor "c2"/.test(half.need[0]), "what's still to read of one is said", half);
const SHOP = png(60, 40, [200, 60, 40]);
const unread = claudeBoard(read(whole), LINK) as Json;
check(unread.need?.length === 1 && /read_asset with slug "1111.*id "abc"/.test(unread.need[0]), "and the pictures on it", unread);
const timed = list("elements", [...elements.slice(6), ["e14", { type: "timer", x: 0, y: 0, seconds: 60 }]], { cursor: "c2" });
const got = claudeBoard(read([...whole.slice(0, 3), timed]), LINK, (id) => (id === "abc" ? SHOP : null)) as Json;
check(got.elements === 14 && got.title === "Kayak orders" && same(Object.keys(JSON.parse(got.files["rows.json"])).sort(), [...Object.keys(boardRows()), "elements/e14"].sort()) && got.files["_blob/abc.png"] === SHOP && got.notes.length === 1 && /1 timer/.test(got.notes[0]), "read whole, it's a whiteboard's files, and says what isn't drawn yet", got);
const without = claudeBoard(read(whole), LINK, () => null, ["abc"]) as Json;
check(/A picture didn't come.*: abc/.test(without.notes?.[0]), "or without a picture that can't be read, which it says", without);
const enc = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([p, x]) => [p, new TextEncoder().encode(JSON.stringify(x))]));
const onDisk = { "orders/artifact.json": { type: "whiteboard" }, "orders/db/board/meta.json": { v: 1, title: "Kayak orders", order: ORDER }, "orders/db/board/pages.json": boardRows()[PAGES], ...Object.fromEntries(elements.map(([id, d]) => [`orders/db/elements/${id}.json`, d])) };
const inn = bringIn(enc(onDisk)) as Json;
check(inn.kind === "whiteboard" && inn.title === "Kayak orders" && same(JSON.parse(new TextDecoder().decode(inn.files["rows.json"])), { ...boardRows(), ...{} }) || Object.keys(JSON.parse(new TextDecoder().decode(inn.files?.["rows.json"]) || "{}")).length === 14, "Open Artifacts' folder, a file for each element, is one too", Object.keys(inn.files || inn));

{
  const shared = { ...enc(onDisk), "orders/_blobs/abc.png": new Uint8Array(SHOP), "orders/_blobs/other.png": new Uint8Array(SHOP) };
  const r = bringIn(shared) as Json;
  check(same(Object.keys(r.files).sort(), ["_blob/abc.png", "board.json", "rows.json"]) && !r.uploads.length && same(inn.uploads, ["abc"]), "with the pictures its elements name, or which of them are missing", [Object.keys(r.files), inn.uploads]);
}
{
  // One is a whiteboard when its board is at the top, or in the one folder everything is in. Further down it's a file of
  // what's above.
  const page = "<title>Go</title><script src=app.js></script>";
  const of = (files: Record<string, unknown>) => {
    const r = bringIn(Object.fromEntries(Object.entries(files).map(([p, x]) => [p, new TextEncoder().encode(typeof x === "string" ? x : JSON.stringify(x))]))) as Json;
    return [r.kind ?? r.error, ...Object.keys(r.files || {}).sort()].join(" ");
  };
  const meta = { v: 1, title: "B", order: [] };
  const rows = { "db/board/meta.json": meta, "db/elements/e1.json": { type: "shape", x: 0, y: 0, width: 80, height: 60 } };
  const pages = [
    of({ "index.html": page, "data/board.json": [[0, 1], [1, 0]] }),
    of({ "index.html": page, "data/board.json": meta, "data/rows.json": {} }),
    of({ "go/index.html": page, "go/data/board.json": meta }),
    of({ "go.html": page, "data/board.json": meta }),
    of({ "index.html": page, ...rows }),
    of({ "go/index.html": page, "go/board/meta.json": meta }),
  ];
  check(same(pages, ["page data/board.json index.html", "page data/board.json data/rows.json index.html", "page data/board.json index.html", "page data/board.json index.html", "page db/board/meta.json db/elements/e1.json index.html", "page board/meta.json index.html"]), "a page with a board.json or a board/meta.json in a folder of its own is a page, with all of its files", pages);
  const others = [of({ "design-system.json": { title: "Harbor" }, "README.md": "# Harbor", "components/Board/board.json": meta }), of({ "canvas.json": { boards: { "a.html": { x: 0, y: 0, w: 9, h: 9 } } }, "a.html": page, "data/board.json": meta }), of({ "doc.md": "# Plan", "files/board.json": meta })];
  check(same(others, ["design system README.md components/Board/board.json design-system.json", "canvas a.html canvas.json data/board.json", "doc doc.md files/board.json"]), "and so is one in a design system, a canvas or a doc", others);
  const boards = [of({ "board.json": meta, "rows.json": {} }), of({ "orders/board.json": meta, "orders/rows.json": {} }), of({ "board.json": meta, "index.html": page }), of({ "README.md": "Exported.", "orders/board.json": meta }), of({ "index.html": page, "SKILL.md": "x", ...rows })];
  check(same(boards, ["whiteboard board.json rows.json", "whiteboard board.json rows.json", "whiteboard board.json index.html rows.json", "whiteboard board.json rows.json", "whiteboard board.json rows.json"]), "one at the top still is, alone, in a folder, with a page beside it or in claude.ai's viewer", boards);
}

// ---------- on a server ----------
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-boards-")));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(5600, 10);
const URL_ = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0", AGENTBOOK_ROWS_QUIET_MS: "400" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env });
const req = async (method: string, p: string, body?: unknown, cookie = ""): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const raw = Buffer.from(await r.arrayBuffer());
  let data: Json = {};
  try {
    data = JSON.parse(raw.toString());
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw, text: raw.toString(), ...data };
};
type Out = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
try {
  for (let i = 0; i < 200 && !(await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)); i++) await sleep(100);
  const me = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie;
  const record = path.join(HOME, "sess-a.jsonl");
  fs.writeFileSync(record, `${whole.slice(0, 3).join("\n")}\n`);
  await req("POST", "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project, transcript: record });
  const page = (id: string) => req("GET", `/api/pages/${id}`, undefined, me);
  const baseOf = async (id: string, v = 0) => new URL((await req("GET", `/api/pages/${id}/artifact${v ? `?v=${v}` : ""}`, undefined, me)).url as string, URL_).pathname.replace(/[^/]*$/, "");
  const rowsAt = async (id: string, v = 0): Promise<Record<string, Json>> => Object.fromEntries(((await req("GET", `${await baseOf(id, v)}_board/rows.json`, undefined, me)).rows as [string, Json][]) || []);
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await req(method, `/api/procs/box-1${p}`, body);
    if (r.status >= 400) throw new Error(String(r.error));
    return r;
  };
  const run = async (t: { run: (args: never, ctx: never) => unknown }, args: Json) => {
    const r = (await Promise.resolve(t.run(args as never, { call, disk: localDisk, where: project } as never)).catch((e: Error) => ({ content: [{ type: "text", text: e.message }], isError: true }))) as Out;
    return { text: r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"), isError: !!r.isError, pictures: r.content.filter((c) => c.type === "image") };
  };

  const made = await req("POST", "/api/pages/artifact", { files: inBase64({ ...boardFiles(), "index.html": "<script>parent.postMessage('mine','*')</script>" }), title: "Kayak orders" }, me);
  const p1 = await page(made.id);
  check(made.status === 200 && isUuid(made.id) && !Object.keys(p1.files || {}).includes("rows.json") && p1.rows?.sha, "a whiteboard is made as any artifact is, its elements kept with its version", made.text);
  const base = await baseOf(made.id);
  const served = await req("GET", `${base}index.html`, undefined, me);
  check(/_board\/board\.js/.test(served.text) && !/'mine'/.test(served.text) && (await req("GET", `${base}_board/board.js`, undefined, me)).status === 200 && (await req("GET", `${base}_board/board.css`, undefined, me)).status === 200, "it's served as agentbook's own page, whatever came with it", served.text.slice(0, 300));
  const first = await rowsAt(made.id);
  check(Object.keys(first).length === 15 && first["elements/e10"].src === "/_blob/abc" && same(first[META].order, ORDER), "with all of its elements, as they came", Object.keys(first));
  let seen = "";
  for (let i = 0; i < 40 && !seen.includes(made.id); i++, await sleep(100)) seen = (await req("GET", "/api/q/search?q=shipping", undefined, me)).text;
  check(seen.includes(made.id), "what's on it is looked through", seen.slice(0, 300));

  // Its edits: fields of two people's, one who can't, versions.
  const edit = (list: object[], cookie = me, key = `k${Math.random()}`) => req("POST", `/api/pages/${made.id}/use`, { op: "board.edit", args: { key, edits: list, since: 0, marks: {} } }, cookie);
  await edit([{ set: "elements/e3", data: { text: "Basket" } }]);
  await edit([{ set: "elements/e3", data: { x: 48 } }]);
  const two = await rowsAt(made.id);
  check(two["elements/e3"].text === "Basket" && two["elements/e3"].x === 48 && two["elements/e3"].w === 180, "two edits of one element, of different fields, both stay", two["elements/e3"]);
  await edit([{ put: "elements/e40", data: { type: "note", ...at, text: "Once" } }], me, "same");
  await edit([{ remove: "elements/e40" }]);
  await edit([{ put: "elements/e40", data: { type: "note", ...at, text: "Once" } }], me, "same");
  check(!(await rowsAt(made.id))["elements/e40"], "one whose answer was lost isn't made twice");
  const no = await edit([{ set: "elements/e3", data: { w: 2 } }, { remove: "elements/e1" }]);
  check(/Couldn't save: e3: w is 8 to 8000/.test(no.error?.message) && (await rowsAt(made.id))["elements/e1"], "one that can't be made says why, and none of them is", no.text);
  const wen = (await req("POST", "/api/auth/test-person", { username: "wen", display_name: "Wen" })).cookie;
  check((await edit([{ remove: "elements/e1" }], wen)).status !== 200, "someone who isn't on it can't");
  await req("POST", "/api/people/wen/contact", { act: "ask" }, me);
  await req("POST", "/api/people/oscar/contact", { act: "yes" }, wen);
  for (const role of ["view", "comment", "edit"]) {
    await req("POST", `/api/pages/${made.id}/contributors`, { user: "wen", role }, me);
    const r = await edit([{ set: "elements/e2", data: { text: `By a ${role}` } }], wen);
    const now = (await rowsAt(made.id))["elements/e2"].text;
    check(role === "edit" ? now === "By a edit" : r.error && now === "How an order goes", role === "edit" ? "an Editor can change it" : `one who can only ${role} can't`, r.text.slice(0, 200));
  }
  for (let i = 0; i < 60 && (await page(made.id)).version < 2; i++) await sleep(100);
  const v = (await page(made.id)).version;
  check(v >= 2 && (await rowsAt(made.id, 1))["elements/e3"].text.startsWith("**Cart**") && (await rowsAt(made.id, v))["elements/e3"].text === "Basket", "a while after, all of it is a version, and the one before has what it had", v);
  const zip = (await unzip((await req("GET", `/api/pages/${made.id}/download?files=1`, undefined, me)).raw, (b, size) => zlib.inflateRawSync(b, { maxOutputLength: Math.max(1, size) }), { max: 1e8, files: 10 })) as Json;
  const home = Object.fromEntries(Object.entries(zip.files || {}).map(([p, b]) => [p.split("/").at(-1)!, Buffer.from(b as Uint8Array).toString()]));
  check(same(Object.keys(home).sort(), ["board.json", "rows.json"]) && JSON.parse(home["rows.json"])["elements/e3"].text === "Basket" && JSON.parse(home["board.json"]).title === "Kayak orders", "taken home, it has its elements", zip.error || Object.keys(home));
  const again = await req("POST", "/api/pages/artifact/import", { files: inBase64(home) }, me);
  const copy = again.id ? again : await req("POST", "/api/pages/artifact", { files: inBase64(home), title: "Copy" }, me);
  check(copy.id && Object.keys(await rowsAt(copy.id)).length === 15, "and can be made again of that", copy.text);
  await req("POST", `/api/pages/${made.id}/restore`, { v: 1 }, me);
  check((await rowsAt(made.id))["elements/e3"].text.startsWith("**Cart**"), "put back, it's as it was");

  // Its pictures: one given shows at once, and goes with each version that has an element naming it.
  const give = (bytes: Buffer, cookie = me, pid = made.id) => req("POST", `/api/pages/${pid}/use`, { op: "assets.upload", args: { type: "image/png", b64: bytes.toString("base64") } }, cookie);
  const PLAN = png(90, 60, [20, 90, 180]);
  const { value: pic } = await give(PLAN);
  const name = `_blob/${sha256(PLAN).slice(0, 32)}`;
  check(pic?.src === `/${name}` && (await give(PLAN)).value?.src === pic.src && (await req("GET", `${await baseOf(made.id)}${name}`)).raw.equals(PLAN), "a picture given to it is there at once, and once when it's given twice", pic);
  check(/only PNG, JPEG/.test((await give(Buffer.from("<html><script>1</script>"))).error?.message) && (await give(PLAN, (await req("POST", "/api/auth/test-person", { username: "zoe", display_name: "Zoe" })).cookie)).status !== 200, "nothing but a picture, and not from just anyone");
  const before = (await page(made.id)).version;
  await edit([{ put: "elements/e50", data: { type: "image", x: 0, y: 700, w: 90, h: 60, src: pic.src } }]);
  for (let i = 0; i < 60 && (await page(made.id)).version === before; i++) await sleep(100);
  const withIt = await page(made.id);
  check(withIt.files?.[`${name}.png`]?.sha === sha256(PLAN), "the next version has it among its files", Object.keys(withIt.files || {}));
  await edit([{ remove: "elements/e50" }]);
  for (let i = 0; i < 60 && (await page(made.id)).version === withIt.version; i++) await sleep(100);
  check(!(await page(made.id)).files?.[`${name}.png`] && (await req("GET", `${await baseOf(made.id, withIt.version)}${name}`)).raw.equals(PLAN), "and one after it's taken off hasn't, while the version before still shows it", Object.keys((await page(made.id)).files || {}));
  await edit([{ put: "elements/e50", data: { type: "image", x: 0, y: 700, w: 90, h: 60, src: pic.src } }]);
  check((await req("GET", `${await baseOf(made.id)}${name}`)).raw.equals(PLAN), "an undo has it again");
  const packed = (await unzip((await req("GET", `/api/pages/${made.id}/download`, undefined, me)).raw, (b, size) => zlib.inflateRawSync(b, { maxOutputLength: Math.max(1, size) }), { max: 1e8, files: 10 })) as Json;
  check(same(Object.keys(packed.files || {}).sort(), [`${name}.png`, "board.json", "rows.json"]), "taken home, it comes along", Object.keys(packed.files || {}));
  const anew = await req("POST", "/api/pages/artifact", { files: Object.fromEntries(Object.entries(packed.files as Record<string, Uint8Array>).map(([p, b]) => [p, Buffer.from(b).toString("base64")])), title: "With its picture" }, me);
  check((await req("GET", `${await baseOf(anew.id)}${name}`)).raw.equals(PLAN), "and is there in one made of that", anew.text);

  // ---------- its person's agents ----------
  const topic = (await run(guide, { topic: "whiteboard" })).text;
  const example = /\nrows\.json: (\{[\s\S]*?\n\})\n/.exec(topic)?.[1] || "";
  fs.mkdirSync(path.join(project, "board"), { recursive: true });
  fs.writeFileSync(path.join(project, "board", "board.json"), '{ "v": 1 }');
  fs.writeFileSync(path.join(project, "board", "rows.json"), example);
  const theirs = await run(writeTool, { title: "Order flow", path: "board" });
  const id = idIn(theirs.text);
  check(!theirs.isError && isUuid(id), "the guide's example can be made", theirs.text);
  const about = await run(dataTool, { artifact: id });
  check(/a whiteboard: http/.test(about.text) && /5 elements: 1 text, 1 container, 2 shape, 1 arrow/.test(about.text) && /Pages: Page 1 \(p1\), 5/.test(about.text), "read, it says how many elements it has, of what, on which pages", about.text);
  const readAll = await run(dataTool, { artifact: id, path: "elements" });
  check(/elements: 5 rows/.test(readAll.text) && /elements\/e4 \{[^\n]*"by":"agent"/.test(readAll.text), "and each, as its agent's", readAll.text);
  const writes = (...w: object[]) => run(dataTool, { artifact: id, writes: w });
  const ok = await writes({ path: "elements/e6", data: { type: "shape", kind: "rounded", x: 24, y: 300, w: 200, h: 100, color: "yellow", text: "Ship in 2 days?" } }, { path: "elements/e3", data: { text: "Basket", color: { __delete__: true } }, merge: true });
  const held = await rowsAt(id);
  check(!ok.isError && held["elements/e6"].by === "agent" && held["elements/e3"].text === "Basket" && !("color" in held["elements/e3"]) && held["elements/e3"].w === 200, "one added, another changed and a field of it taken out", [ok.text, held["elements/e3"]]);
  const NO: [string, RegExp, object][] = [
    ["a sticky note", /e7: sticky notes are people's. Use a shape/, { path: "elements/e7", data: { type: "note", ...at } }],
    ["a field there isn't", /e7: "fill" isn't a field of a shape/, { path: "elements/e7", data: { type: "shape", ...at, fill: "blue" } }],
    ["a change that leaves it wrong", /e3: kind is rect/, { path: "elements/e3", data: { kind: "star" }, merge: true }],
    ["a row that's no element", /isn't on a whiteboard: an element is elements\/<id>/, { path: "notes/n1", data: { a: 1 } }],
    ["an order that's none", /board\/meta is/, { path: "board/meta", data: { title: "x" } }],
  ];
  for (const [label, re, w] of NO) {
    const r = await writes({ path: "elements/e2", data: { y: 93 }, merge: true }, w);
    check(r.isError && re.test(r.text) && (await rowsAt(id))["elements/e2"].y === 92, `refused, with why, and nothing written: ${label}`, r.text);
  }
  await req("POST", `/api/pages/${id}/use`, { op: "board.edit", args: { key: "lock", edits: [{ set: "elements/e4", data: { locked: true } }] } }, me);
  const locked = await writes({ path: "elements/e4", data: { text: "x" }, merge: true });
  const lockedOff = await writes({ path: "elements/e4", delete: true });
  check(/e4 is locked/.test(locked.text) && /e4 is locked/.test(lockedOff.text), "nor one its person locked", locked.text);
  // A picture, by its file where the agent works.
  fs.writeFileSync(path.join(project, "shop.png"), SHOP);
  const shown = await writes({ path: "elements/e10", data: { type: "image", x: 400, y: 300, w: 120, h: 80, src: "shop.png", alt: "The shop" } });
  const e10 = (await rowsAt(id))["elements/e10"];
  check(!shown.isError && e10?.src === `/_blob/${sha256(SHOP).slice(0, 32)}` && (await req("GET", `${await baseOf(id)}${e10.src.slice(1)}`)).raw.equals(SHOP), "a picture where it works goes on the board", [shown.text, e10]);
  const gone = await writes({ path: "elements/e11", data: { type: "image", ...at, src: "nowhere.png" } });
  const unknown = await writes({ path: "elements/e11", data: { type: "image", ...at, src: "/_blob/nowhere" } });
  check(gone.isError && /there's no picture at .*nowhere\.png/.test(gone.text) && unknown.isError && /e11: there's no picture "\/_blob\/nowhere"/.test(unknown.text), "one that isn't there is refused, with why", [gone.text, unknown.text]);
  fs.mkdirSync(path.join(project, "pictured", "img"), { recursive: true });
  fs.writeFileSync(path.join(project, "pictured", "board.json"), '{ "v": 1 }');
  fs.writeFileSync(path.join(project, "pictured", "img", "shop.png"), SHOP);
  fs.writeFileSync(path.join(project, "pictured", "rows.json"), JSON.stringify({ "elements/e1": { type: "image", x: 0, y: 0, w: 120, h: 80, src: "img/shop.png" } }));
  const pictured = await run(writeTool, { title: "Pictured", path: "pictured" });
  const pictureRow = (await rowsAt(idIn(pictured.text)))["elements/e1"];
  check(!pictured.isError && pictureRow?.src === e10.src && same(Object.keys((await page(idIn(pictured.text))).files).sort(), [`${e10.src.slice(1)}.png`, "board.json", "index.html"]), "or with the folder one is made of", [pictured.text, pictureRow]);
  fs.writeFileSync(path.join(project, "pictured", "rows.json"), JSON.stringify({ "elements/e1": { type: "image", x: 0, y: 0, w: 120, h: 80, src: "/_blob/nowhere" } }));
  const lacking = await run(writeTool, { title: "Lacking", path: "pictured" });
  check(lacking.isError && /e1: there's no picture/.test(lacking.text), "which is refused when it names one that isn't in it", lacking.text);
  await writes({ path: "elements/e10", delete: true });
  const onPage = await run(pageRead, { page: id });
  check(/ab_artifact_data reads them/.test(onPage.text) && /topic whiteboard/.test(onPage.text), "ab_page_read says where its elements are", onPage.text.slice(0, 800));
  const big = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`elements/e${i + 1}`, { type: "shape", x: i * 10, y: 0, w: 80, h: 80, color: "blue", text: "A step of the way, with words on it" }]));
  fs.writeFileSync(path.join(project, "board", "rows.json"), JSON.stringify(big));
  const long = idIn((await run(writeTool, { title: "Long", path: "board" })).text);
  const ids = new Set<string>();
  let offset: number | undefined;
  let reads = 0;
  for (; reads < 12; reads++) {
    const r = await run(dataTool, { artifact: long, path: "elements", ...(offset ? { offset } : {}) });
    for (const m of r.text.matchAll(/^(elements\/\S+) /gm)) ids.add(m[1]);
    offset = Number(/offset: (\d+)/.exec(r.text)?.[1]) || undefined;
    if (!offset) break;
  }
  check(ids.size === 1200 && reads > 0, "a long one is read in parts, all of it", `${ids.size} in ${reads + 1}`);

  // From claude.ai, by its session's record; then a later copy into the same one.
  const part = await run(bring, { url: LINK });
  check(part.isError && /To bring in this whiteboard, read what's left/.test(part.text) && /cursor "c2"/.test(part.text), "ab_artifact with its link says what's left to read", part.text);
  fs.appendFileSync(record, `${whole[3]}\n`);
  const lacks = await run(bring, { url: LINK });
  check(lacks.isError && /read_asset with .*id "abc"/.test(lacks.text), "then the picture on it", lacks.text);
  const saved = path.join(record.replace(/\.jsonl$/, ""), "tool-results", "shop.png");
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.writeFileSync(saved, SHOP);
  fs.appendFileSync(record, `${said(`${A}read_asset`, { slug: SLUG, id: "abc" }, [`Saved to ${saved}`])}\n`);
  const brought = await run(bring, { url: LINK });
  const bid = /the whiteboard "([\w-]+)"/.exec(brought.text)?.[1] || "";
  check(!!bid && /13 elements/.test(brought.text) && Object.keys(await rowsAt(bid)).length === 15 && (await page(bid)).from === LINK, "read whole, it's a whiteboard of the person's", brought.text);
  fs.appendFileSync(record, `${list("elements", elements.slice(0, 5))}\n`);
  const later = await run(bring, { url: LINK, into: bid });
  check(/It's v2 of the whiteboard/.test(later.text) && Object.keys(await rowsAt(bid)).length === 7 && Object.keys(await rowsAt(bid, 1)).length === 15, "brought again into it, it's its next version", later.text);
  for (const [p, x] of Object.entries(onDisk)) {
    fs.mkdirSync(path.dirname(path.join(project, p)), { recursive: true });
    fs.writeFileSync(path.join(project, p), JSON.stringify(x));
  }
  const folder = await run(bring, { path: "orders" });
  check(idIn(folder.text) && !folder.isError, "a folder of Open Artifacts' is brought in", folder.text);
  const asWritten = await run(writeTool, { title: "From a folder", path: "orders" });
  check(!asWritten.isError && Object.keys(await rowsAt(idIn(asWritten.text))).length === 15, "or written as an artifact", asWritten.text);

  // ---------- looked at ----------
  if (!chromePath()) console.log("SKIP  the look: no Chrome here (AGENTBOOK_CHROME names one)");
  else {
    const clean = await run(artifactCheck, { artifact: id });
    check(!clean.isError && clean.pictures.length === 1 && /6 elements/.test(clean.text) && /Nothing went wrong/.test(clean.text), "the guide's example looks right, with a picture of it", clean.text);
    await writes({ path: "elements/e7", data: { type: "shape", x: 180, y: 340, w: 90, h: 40, color: "pink", text: "Far more words than a shape this small can hold" } }, { path: "elements/e8", data: { type: "arrow", from: "e7", to: "e99" } }, { path: "board/pages", data: { v: 1, pages: { p1: { name: "Now", at: 0 }, p2: { name: "Next", at: 1 } } } }, { path: "elements/e9", data: { type: "shape", x: 0, y: 0, w: 200, h: 100, color: "blue", text: "Later", page: "p2" } });
    const look = await run(artifactCheck, { artifact: id });
    if (process.env.AGENTBOOK_SHOT_DIR) look.pictures.forEach((p, i) => fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR!, `board-look-${i}.jpg`), Buffer.from(p.data!, "base64")));
    check(look.pictures.length === 2 && /Now: e7 .*need \d+ px more height/.test(look.text) && /e6 .* and e7 .* overlap/.test(look.text) && /e8 goes to e99, which isn't on the board/.test(look.text), "a look says what's cut, what overlaps and which arrow goes nowhere, with a picture of each page", look.text);
  }

  // ---------- one from elsewhere ----------
  const named = (els: Record<string, Json>) => Object.fromEntries(Object.entries(els).map(([k, d]) => [`elements/${k}`, d]));
  fs.mkdirSync(path.join(project, "theirs"), { recursive: true });
  fs.writeFileSync(path.join(project, "theirs", "board.json"), JSON.stringify({ asIs: true }));
  fs.writeFileSync(path.join(project, "theirs", "rows.json"), JSON.stringify(named(THEIRS)));
  const from = idIn((await run(writeTool, { title: "From elsewhere", path: "theirs" })).text);
  const change = (list: object[], pid = from) => req("POST", `/api/pages/${pid}/use`, { op: "board.edit", args: { key: `k${Math.random()}`, edits: list, since: 0, marks: {} } }, me);
  const its = async () => JSON.stringify(sorted(Object.fromEntries(Object.entries(await rowsAt(from)).filter(([p]) => p !== META))));
  const off = Object.keys(THEIRS).map((k) => ({ remove: `elements/${k}` }));
  await change(off);
  const none = await its();
  const back = await change(Object.entries(named(THEIRS)).map(([put, data]) => ({ put, data })));
  check(none === "{}" && (await its()) === JSON.stringify(sorted(named(THEIRS))), "elements from elsewhere, taken off, are put back as they were", back.error?.message || none);
  const pastes = [{ put: "elements/e8.a", data: { ...THEIRS.e1, x: 24, y: 24 } }, { put: "elements/e9.a", data: { ...THEIRS.e2, x: 24, page: "p2" } }];
  const copy1 = await change(pastes);
  await change([...off, { remove: "elements/e8.a" }, { remove: "elements/e9.a" }]);
  const copy2 = await change(pastes);
  check(!copy1.error && !copy2.error && Object.keys(JSON.parse(await its())).join() === "elements/e8.a,elements/e9.a", "and copied, or pasted once they're gone", copy1.error?.message || copy2.error?.message);
  const NEW = [await change([{ put: "elements/e9", data: { ...THEIRS.e1, shadow: 1 } }]), await change([{ put: "elements/e9", data: THEIRS.e1 }], made.id), await run(dataTool, { artifact: from, writes: [{ path: "elements/e9", data: THEIRS.e1 }] })];
  check(NEW.every((r) => /e9: "shadow" isn't a field of a shape/.test(r.error?.message || r.text)) && !JSON.parse(await its())["elements/e9"], "a new one is refused as ever, one like it on another board too, and an agent's", NEW.map((r) => r.text));
  for (let i = 0; i < 60 && Object.keys(await rowsAt(from, (await page(from)).version)).length !== 3; i++) await sleep(100);
  await server.restart("agentbook-server");
  for (let i = 0; i < 100 && !(await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)); i++) await sleep(100);
  // One that has none like it on the board.
  const since = await change([{ put: "elements/e3", data: THEIRS.e3 }]);
  check(!since.error && JSON.parse(await its())["elements/e3"]?.size === 900, "and one taken off before agentbook started again is put back", since.text);
} finally {
  server.kill("SIGTERM");
  await sleep(300);
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
