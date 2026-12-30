// The picture on an artifact's card in Artifacts (web/components/artifacts/tiles.tsx): what it opens on, light and dark.
// This server can't start a browser, so a machine of its owner's takes it in headless Chrome (cardPicture in
// plugin/cli/artifact-look.ts), of a link like the one ab_artifact_check looks at: this page's own machine when it's on,
// else the artifact's, else any other that's on.
//
// - Taken when its owner opens Artifacts and it has none of what it is now, and soon after it changes. One at a time,
//   the latest changed first. The one before it shows until the new one is in.
// - Of its files and its rows as they were last kept in a version (keyOf), so a new title doesn't take another.
// - For its owner alone: it's drawn as them, and an app shows each person their own rows and what they may see.
// - Files of this page's, never sent to another of yours, which takes its own. They go with the artifact.
//
// One that can't be taken (no machine on, no Chrome, nothing on its first screen) leaves the card as its emoji.

import fs from "node:fs";
import path from "node:path";
import { sha256 } from "../../plugin/shared/hash.ts";
import { imageType } from "../../plugin/shared/pictures.ts";
import type { Page } from "../../plugin/shared/types.ts";
import type { Device } from "../relay.ts";
import { SERVER_HOME } from "../config.ts";
import { accounts, log, relay, state, storage, store } from "../core/state.ts";
import { fail, ok, route } from "../core/http.ts";
import { machineOfDevice, ownMachine, recordMachine } from "../core/machines.ts";
import { pushLive } from "../core/services.ts";
import type { ReadAnswer } from "../core/types.ts";
import { bring } from "../page-bytes.ts";
import { endLook, isArtifact, lookLink } from "./artifacts.ts";
import { pageOr404, pageOwner } from "./pages.ts";
import { viewSources } from "./views.ts";

// How long after a change (an agent often saves several in a row). 0: no pictures at all.
const SOON_MS = Number(process.env.AGENTBOOK_APP_PICTURES_MS ?? 15e3);
const AGAIN_MS = 30 * 60e3; // before one that couldn't be taken is tried again
const PICTURE_MAX = 2 * 1024 * 1024;
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

/* ---------- what's kept ---------- */

// Each a file: <its page, hashed>-<what it's of>-<theme>.jpg. `kept`: what each page's is of.
const files = storage.files(path.join(SERVER_HOME, "app-pictures"));
const NAME = /^([0-9a-f]{16})-([0-9a-f]{16})-(light|dark)\.jpg$/;
const hashOf = (text: string) => sha256(text).slice(0, 16);
const nameOf = (page: string, key: string, theme: Theme) => `${page}-${key}-${theme}.jpg`;
const kept = new Map<string, string>();
for (const n of files.list()) {
  const m = NAME.exec(n);
  if (m && THEMES.every((t) => files.exists(nameOf(m[1], m[2], t)))) kept.set(m[1], m[2]);
}
const keys = new WeakMap<object, { rows: string; key: string }>();
function keyOf(p: Page): string {
  const rows = p.rows?.sha || "";
  let k = keys.get(p.files!);
  if (k?.rows !== rows) keys.set(p.files!, (k = { rows, key: hashOf(JSON.stringify([Object.entries(p.files!).map(([at, f]) => [at, f.sha]).sort(), rows])) }));
  return k!.key;
}
// Files of no page here, and what a page's was before.
function tidy() {
  const here = new Set(Object.values(state.pages).filter(isArtifact).map((p) => hashOf(p.id)));
  for (const page of kept.keys()) if (!here.has(page)) kept.delete(page);
  for (const n of files.list()) {
    const m = NAME.exec(n);
    if (m && kept.get(m[1]) !== m[2]) files.remove(n);
  }
}

/* ---------- taking them ---------- */

const due = new Set<string>();
const failed = new Map<string, { key: string; at: number }>();
const noChrome = new Map<string, number>(); // machines without one, by device, and when they said so
const lately = (at: number | undefined) => at != null && Date.now() - at < AGAIN_MS;
const wants = (p: Page | undefined): p is Page => {
  if (!p || !SOON_MS || !isArtifact(p) || p.archived || !p.files) return false;
  const key = keyOf(p);
  const f = failed.get(p.id);
  return kept.get(hashOf(p.id)) !== key && !(f?.key === key && lately(f.at));
};
function machinesFor(p: Page): Device[] {
  const owner = pageOwner(p);
  const rank = (D: Device) => ((m) => (m === ownMachine() ? 0 : m === recordMachine(p) ? 1 : 2))(machineOfDevice(D));
  return [...relay.devices.values()].filter((D) => relay.ownerOf(D)?.id === owner && relay.online(D) && !lately(noChrome.get(D.id))).sort((a, b) => rank(a) - rank(b));
}
// -> null once it's taken, or why not.
async function take(p: Page): Promise<string | null> {
  const key = keyOf(p);
  const owner = accounts.byId(pageOwner(p) || "");
  if (!owner) return "nobody owns it";
  const lacks = await bring(p, Object.values(p.files!));
  if (lacks) return lacks;
  let why = "no machine that's on can take one";
  for (const D of machinesFor(p)) {
    const { token, ...link } = lookLink(p, p.version, owner);
    const r = (await relay.read(D, "read.app_picture", link, { wait: 90e3 }).finally(() => endLook(token))) as ReadAnswer<{ blank?: boolean } & Partial<Record<Theme, string>>>;
    const a = r.data;
    if (!a || r.error) {
      why = `${D.name}: ${r.error || "no answer"}`;
      if (r.status === 501) noChrome.set(D.id, Date.now());
      continue;
    }
    if (a.blank) return "its first screen shows nothing";
    const bufs = THEMES.map((t) => Buffer.from(String(a[t] || ""), "base64"));
    if (bufs.some((b) => imageType(b) !== "image/jpeg" || b.length > PICTURE_MAX)) return `${D.name} sent no picture`;
    THEMES.forEach((t, i) => files.write(nameOf(hashOf(p.id), key, t), bufs[i]));
    kept.set(hashOf(p.id), key);
    tidy();
    pushLive();
    return null;
  }
  return why;
}

// The one of what it is now, light, for whoever may see it as its owner does (./public-site.ts says when that is).
export function pictureNow(p: Page): Buffer | null {
  const key = isArtifact(p) && p.files ? keyOf(p) : null;
  return key && kept.get(hashOf(p.id)) === key ? files.read(nameOf(hashOf(p.id), key, "light")) : null;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let taking = false;
function soon(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void takeAll();
  }, ms);
  timer.unref?.();
}
async function takeAll() {
  if (taking) return;
  taking = true;
  try {
    while (due.size) {
      const next = [...due].map((id) => state.pages[id]).filter(wants).sort((a, b) => b.updated.localeCompare(a.updated))[0];
      if (!next) break;
      due.delete(next.id);
      const key = keyOf(next);
      const why = await take(next).catch((e) => String(e.message));
      if (!why) failed.delete(next.id);
      else {
        failed.set(next.id, { key, at: Date.now() });
        log(`pictures: none of ${next.id}: ${why}`);
      }
    }
    due.clear();
  } finally {
    taking = false;
  }
}
store.onChange((op) => {
  const id = "pid" in op ? String(op.pid) : op.t === "record.put" && op.kind === "pages" ? op.id : null;
  if (!id || !wants(state.pages[id])) return;
  due.add(id);
  soon(SOON_MS);
});

/* ---------- on the page ---------- */

// Its owner opened Artifacts: each of theirs with none of what it is now.
route("POST", "/api/pages/shots", (req, res) => {
  for (const p of Object.values(state.pages)) if (pageOwner(p) === req.user.id && wants(p)) due.add(p.id);
  if (due.size) soon(0);
  ok(res, { due: due.size });
});
viewSources.push((req, v) => {
  for (const p of v.pages) {
    const shot = p.kind === "artifact" && p.mine && kept.get(hashOf(p.id));
    if (shot) p.shot = shot;
  }
});
route("GET", "/api/pages/:id/shot", (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id, "manage");
  if (!p) return;
  const key = kept.get(hashOf(p.id));
  const name = key && nameOf(hashOf(p.id), key, query.get("theme") === "dark" ? "dark" : "light");
  const size = name ? files.stat(name)?.size : null;
  if (!size) return fail(res, 404, "No picture");
  res.writeHead(200, {
    "content-type": "image/jpeg",
    "content-length": size,
    "cache-control": query.get("v") === key ? "private, max-age=31536000, immutable" : "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
  });
  fs.createReadStream(files.path(name as string)).pipe(res);
});
