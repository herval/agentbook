#!/usr/bin/env node
// What a post's pin shows in Pictures, and which column each pin goes in (web/lib/pins.ts).
// Run: node test/pins.ts

import assert from "node:assert/strict";
import { PIC_GUESS, PIC_MAX, PIC_MIN, columnsFor, coverPic, placePins, shownRatio } from "../web/lib/pins.ts";

type In = Parameters<typeof coverPic>[0];
const at = (min: number) => `2026-12-16T10:${String(min).padStart(2, "0")}:00.000Z`;
const thread = (...msgs: object[]) => ({ title: "A thread", updated: at(0), last_messages: msgs }) as unknown as In;
const file = (id: string, min: number, from = "agent") => ({ id, name: `${id}.png`, title: id, from, at: at(min) });
const compare = (kind: string, min: number, pictures: object[]) => ({ id: `m${min}`, from: "agent", at: at(min), shape: { compare: { kind, pictures } } });

assert.equal(coverPic(thread(), []), null, "no pictures, no cover");
assert.equal(coverPic(thread(), [file("new", 9), file("old", 2)])?.id, "new", "the latest picture its agent sent");
assert.equal(coverPic(thread(), [file("yours", 9, "human"), file("its", 2)])?.id, "its", "its agent's before yours");
assert.equal(coverPic(thread(), [file("yours", 9, "human")])?.id, "yours", "yours when there's no other");
const two = [{ picture: "/a.png", label: "Before" }, { picture: "/b.png", label: "After" }];
assert.equal(coverPic(thread(compare("before_after", 5, two)), [])?.named, "/b.png", "before and after: what it looks like now");
assert.equal(coverPic(thread(compare("options", 5, [{ picture: "/a.png" }, { picture: "/b.png", pick: true }])), [])?.named, "/b.png", "options: the one its agent picked");
assert.equal(coverPic(thread(compare("options", 5, two)), [])?.named, "/a.png", "or the first");
assert.equal(coverPic(thread(compare("sizes", 5, [{ picture: "/p.png", frame: "phone" }, { picture: "/d.png", frame: "desktop" }])), [])?.named, "/d.png", "sizes: the desktop");
assert.equal(coverPic(thread({ id: "m", from: "agent", at: at(3), shape: { cards: [{ title: "Text only" }, { title: "Kin Khao", image: "https://x.test/k.jpg" }] } }), [])?.named, "https://x.test/k.jpg", "a card's picture");
assert.equal(coverPic(thread(compare("before_after", 5, two)), [file("later", 8)])?.id, "later", "a picture sent after a compare is later");
assert.equal(coverPic(thread(compare("before_after", 5, two)), [file("earlier", 4)])?.named, "/b.png", "and a compare after the pictures stands for them");
assert.equal(coverPic(thread({ id: "m", from: "agent", at: at(3), shape: { compare: { kind: "numbers", numbers: [] } } }), []), null, "numbers aren't a picture");

assert.equal(shownRatio(0.6), 0.6);
assert.equal(shownRatio(9), PIC_MAX, "a whole page's scroll shows its top");
assert.equal(shownRatio(0.02), PIC_MIN, "a strip isn't a line");
for (const r of [undefined, null, 0, NaN, Infinity]) assert.equal(shownRatio(r), PIC_GUESS, "not loaded yet");

assert.equal(columnsFor(366), 2, "a phone has two");
assert.equal(columnsFor(0), 2);
assert.equal(columnsFor(680), 2, "a page's middle column");
assert.equal(columnsFor(1100), 4, "a laptop's feed");
assert.ok(columnsFor(1660) > 4, "more on a wide screen");

const pins = (...tall: number[]) => tall.map((t, i) => ({ key: `k${i}`, tall: t }));
const placed = new Map<string, number>();
const first = pins(1, 1, 1, 2, 1, 1);
assert.deepEqual(placePins(first, 3, placed), [[0, 3], [1, 4], [2, 5]], "the newest go across the top, then each in the shortest");
const grown = first.map((p, i) => (i ? p : { ...p, tall: 5 }));
assert.deepEqual(placePins(grown, 3, placed), [[0, 3], [1, 4], [2, 5]], "a picture turning out taller moves none");
assert.deepEqual(placePins([...grown, { key: "more", tall: 1 }], 3, placed)[1], [1, 4, 6], "and what comes next goes in the shortest");
assert.deepEqual(placePins([{ key: "new", tall: 1 }, ...first], 3, placed)[0].slice(0, 2), [0, 1], "one that comes in on top goes first in its column");
assert.deepEqual(placePins(first, 2, placed).flat().sort(), [0, 1, 2, 3, 4, 5], "with fewer columns, none is lost");

console.log("All passed");
