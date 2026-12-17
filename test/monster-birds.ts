#!/usr/bin/env node
// Run with node test/monster-birds.ts. The same agent has the same face without a
// profile, regardless of which other agents have loaded or in which order.
import assert from "node:assert/strict";
import { AVATAR_BIRDS, isAvatarBird } from "../plugin/shared/avatar-birds.ts";
import { birdFor, birdSrc, birdSvg, colors, flock } from "../web/lib/birds.ts";

const common = ["claude", "codex", "grok", "hermes", "antigravity", "dsh", "openclaw"];
assert.deepEqual(common.map((id) => birdFor(id).name), ["Orbit", "Nib", "Huff", "Echo", "Pip", "Chomp", "Mango"]);
const first = birdFor("laptop~codex");
const laptop = common.map((id) => birdFor("laptop~" + id));
assert.deepEqual(laptop.map((b) => b.color), common.map((id) => birdFor(id).color));
assert.equal(new Set([...common.map(birdFor), ...laptop].map((b) => b.name)).size, 2 * common.length, "the two machines have distinct silhouettes");

const names = Object.keys(flock) as (keyof typeof flock)[];
assert.equal(names.length, 18);
assert.deepEqual(AVATAR_BIRDS, names, "the picker and server support every drawing");
assert(names.every(isAvatarBird));
for (const value of ["constructor", "__proto__", "Pip ", "pip", null, {}, ["Pip"]]) assert(!isAvatarBird(value));
assert.equal(new Set(names.map((name) => birdSvg({ name, color: "blue" }))).size, names.length);
const images = new Set<string>();
for (const name of names) {
  for (const color of Object.keys(colors) as (keyof typeof colors)[]) {
    for (const gaze of [0, 1, 2] as const) {
      const spec = { name, color, gaze };
      const svg = birdSvg(spec);
      assert.doesNotMatch(svg, /undefined|NaN|<script|<image|href=/);
      const src = birdSrc(spec);
      assert.equal(src, "data:image/svg+xml," + encodeURIComponent(svg));
      images.add(src);
    }
  }
}
assert.equal(images.size, 18 * 9 * 3);

// Even unusual IDs can only select an existing drawing.
for (const id of ["constructor", "__proto__", "toString", "bird🐣", '"><image href="elsewhere">']) {
  assert(images.has(birdSrc(birdFor(id))));
}
const assigned = new Set(Array.from({ length: 10000 }, (_, i) => birdSrc(birdFor("agent-" + i))));
assert.equal(assigned.size, images.size, "all variants are reachable");
assert.deepEqual(birdFor("laptop~codex"), first);
console.log(`${names.length} birds, ${images.size} distinct SVGs, stable agent assignments.`);
