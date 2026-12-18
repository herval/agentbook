#!/usr/bin/env node
// Your profile travels page to page (server/profile.ts), in one process with two pages, alpha's and beta's, each
// sending the other what it has: what each had before profiles traveled is kept as set long ago, so a picture on one
// reaches the other that had none; what you set since on either wins, field by field, and an older one changes
// nothing. A picture goes only with its bytes, the ones it says; a page takes it only for its own person, and doesn't
// send again what the other has.
// Run: node test/profile.ts

import { pictureOf } from "../plugin/shared/pictures.ts";
import { createProfile, PROFILE_FIELDS, PROFILE_PATH, type Profile } from "../server/profile.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import type { Avatar } from "../plugin/shared/types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A tiny PNG, and another: a picture is named by what's in it.
const png = (n: number) => Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.from([0, 0, 0, n, 0, 0, 0, n, 8, 6, 0, 0, 0])]);
const P1 = png(1);
const P2 = png(2);
const pic1 = pictureOf(P1);
const pic2 = pictureOf(P2);

type Other = { profile: ReturnType<typeof createProfile> };
const UID = "u-oscar";
// Whether the pages answer as ones with today's code do, saying what they take (server/api/mesh.ts).
const knows = { all: true };
function makePage(name: string, person: string, me: Profile) {
  const meta = new Map<string, string>();
  const files = new Map<string, Buffer>();
  const lines: string[] = [];
  let other: Other | null = null;
  const calls: { to: string; body: Record<string, unknown> }[] = [];
  const row: PeerRow = { name: name === "alpha" ? "beta" : "alpha", machine: "m-other", key: "k-other", site: "https://other.example" } as PeerRow;
  const profile = createProfile({
    person: () => person,
    profileOf: (uid) => (uid === person ? { ...me } : null),
    setProfile: (_uid, p) => Object.assign(me, p),
    peers: () => [row],
    fetch: async (_row, p, init) => {
      const body = JSON.parse(init.body);
      calls.push({ to: p, body });
      if (p !== PROFILE_PATH || !other) return new Response("{}", { status: 404 });
      const r = other.profile.take(body, name);
      return new Response(JSON.stringify("error" in r || !knows.all ? r : { ...r, knows: PROFILE_FIELDS }), { status: "error" in r ? r.status : 200 });
    },
    meta: { get: (k) => meta.get(k) ?? null, set: (k, v) => void meta.set(k, v) },
    pictures: {
      has: (p: Avatar) => files.has(p.image),
      read: (p: Avatar) => files.get(p.image) || null,
      save: (buf) => {
        const p = pictureOf(buf);
        files.set(p.image, buf);
        return p;
      },
    },
    log: (l) => void lines.push(l),
  });
  return { name, me, files, calls, lines, profile, row, pair: (p: Other) => (other = p) };
}

// Alpha's page has oscar's picture; beta's, linked to it before pictures went, has none.
const alpha = makePage("alpha", UID, { display_name: "Oscar", bio: "", avatar: { image: pic1.image, type: pic1.type } });
alpha.files.set(pic1.image, P1);
const beta = makePage("beta", UID, { display_name: "Oscar", bio: "", avatar: null });
alpha.pair(beta);
beta.pair(alpha);

// ---------- what each had before ----------
await alpha.profile.sendTo(alpha.row);
check(beta.me.avatar?.image === pic1.image && beta.files.get(pic1.image)?.equals(P1), `alpha's picture reaches beta's page, with its bytes (${JSON.stringify(beta.me.avatar)})`);
check(beta.me.display_name === "Oscar", "the name stays as it was");
check(alpha.calls.length === 1 && typeof alpha.calls[0].body.picture === "string", "one call, with the picture in it");
check(beta.profile.marks()?.avatar?.at === "2000-01-01T00:00:00.000Z", "kept as set long ago, as it was there");
await beta.profile.sendTo(beta.row);
check(beta.calls.length === 0, "beta has nothing to send back: alpha's page has what it has");
await alpha.profile.sendTo(alpha.row);
check(alpha.calls.length === 1, "nor alpha again, until something changes");

// ---------- set since, on either ----------
beta.me.bio = "Builds things";
beta.me.display_name = "Oscar O.";
beta.profile.edited(["bio", "display_name"]);
await sleep(50);
check(alpha.me.bio === "Builds things" && alpha.me.display_name === "Oscar O.", `a bio and name set on beta's page reach alpha's (${alpha.me.display_name}, ${alpha.me.bio})`);
check(alpha.me.avatar?.image === pic1.image, "and the picture there stays");
alpha.me.avatar = { image: pic2.image, type: pic2.type };
alpha.files.set(pic2.image, P2);
alpha.profile.edited(["avatar"]);
await sleep(50);
check(beta.me.avatar?.image === pic2.image && beta.files.has(pic2.image), "a new picture set on alpha's page reaches beta's");
alpha.me.avatar = null;
alpha.profile.edited(["avatar"]);
await sleep(50);
check(beta.me.avatar === null, "and none, set there, is none here too");

// A name taken off on one page (their username shows) is off on the other too.
beta.me.display_name = null;
beta.profile.edited(["display_name"]);
await sleep(50);
check(alpha.me.display_name === "" || alpha.me.display_name === null, `a name taken off on beta's page is off on alpha's (${JSON.stringify(alpha.me.display_name)})`);
beta.me.display_name = "Oscar O.";
beta.profile.edited(["display_name"]);
await sleep(50);
check(alpha.me.display_name === "Oscar O.", "and back");

// Only an explicit choice travels to another linked page. A reset must travel too.
check(!beta.profile.marks()?.theme, "the default theme has no edit time");
alpha.me.theme = "getaway";
alpha.profile.edited(["theme"]);
await alpha.profile.sendTo(alpha.row);
check(beta.me.theme === "getaway", "a theme reaches the same person's other machine");
const firstTheme = beta.profile.marks()?.theme;
beta.me.theme = "original";
beta.profile.edited(["theme"]);
await beta.profile.sendTo(beta.row);
check(String(alpha.me.theme) === "original", "Original resets both machines");
beta.profile.take({ person: UID, set: { theme: firstTheme } }, "alpha");
check(beta.me.theme === "original", "a delayed theme cannot undo the reset");

// Invisible (server/presence.ts) goes to every page too, and to one whose code was older as its machine is next back.
const sends = () => alpha.calls.length;
alpha.me.invisible = true;
knows.all = false;
alpha.profile.edited(["invisible"]);
await sleep(50);
delete beta.me.invisible;
const asked = sends();
await alpha.profile.sendTo(alpha.row);
check(sends() === asked, "a page with older code, which takes the rest, isn't sent the same again and again");
knows.all = true;
alpha.profile.hello("beta");
await alpha.profile.sendTo(alpha.row);
check(sends() === asked + 1, "but is as its machine is back, with newer code maybe");
alpha.profile.hello("beta");
await alpha.profile.sendTo(alpha.row);
check(sends() === asked + 1, "and not once it has all of it");
alpha.me.invisible = false;
alpha.profile.edited(["invisible"]);
await sleep(50);
check((beta.me as Profile).invisible === false, "visible again on one is visible on the other");

// ---------- older, or not right ----------
const old = { person: UID, set: { bio: { v: "Old bio", at: "2020-01-01T00:00:00.000Z" } } };
check(JSON.stringify(beta.profile.take(old, "alpha")) === '{"took":[]}' && beta.me.bio === "Builds things", "a bio set before the one here changes nothing");
const later = new Date(Date.now() + 60e3).toISOString();
beta.profile.take({ person: UID, set: { theme: { v: "bitmap", at: later } } }, "alpha");
beta.profile.take({ person: "another", set: { theme: { v: "slip", at: later } } }, "alpha");
check(beta.me.theme === "original", "unknown themes and another person's theme are ignored");
const bare = { person: UID, set: { avatar: { v: { image: pic1.image.replace(/^./, "f"), type: "image/png" }, at: later } } };
beta.profile.take(bare, "alpha");
check(beta.me.avatar === null, "a picture without its bytes isn't taken");
const wrong = { person: UID, set: { avatar: { v: { image: "0".repeat(20), type: "image/png" }, at: later } }, picture: P1.toString("base64") };
beta.profile.take(wrong, "alpha");
check(beta.me.avatar === null, "nor one with another picture's bytes");
const junk = { person: UID, set: { display_name: { v: "x".repeat(61), at: later }, avatar: { v: { emoji: "not an emoji at all" }, at: later } } };
beta.profile.take(junk, "alpha");
check(beta.me.display_name === "Oscar O." && beta.me.avatar === null, "nor a name too long, or an emoji that isn't one");
const other = beta.profile.take({ person: "u-someone", set: { bio: { v: "Hi", at: later } } }, "alpha");
check("error" in other && other.status === 409 && beta.me.bio === "Builds things", "nor another person's");

// ---------- a clock ahead ----------
const ahead = new Date(Date.now() + 3600e3).toISOString();
beta.profile.take({ person: UID, set: { bio: { v: "From the future", at: ahead } } }, "alpha");
check(beta.me.bio === "From the future", "a bio set on a page whose clock is ahead is taken");
beta.me.bio = "Now";
beta.profile.edited(["bio"]);
check((beta.profile.marks()?.bio?.at || "") > ahead, "and one set here after it is still later");
await sleep(50);
check(alpha.me.bio === "Now", "so it wins on alpha's page too");

if (failures) console.log(`\n${failures} failed`);
else console.log("\nAll checks passed");
process.exit(failures ? 1 : 0);
