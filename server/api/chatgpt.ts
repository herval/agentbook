// Import from ChatGPT (design/chatgpt-imports.md). A machine of the person's with Codex on it reads their ChatGPT, as it's
// signed in there (plugin/cli/chatgpt.ts); this asks it for what there is, and makes what they pick theirs: a page a doc,
// with the pages inside it as docs inside, and a site that's only files an app. Both private. It's only ever asked for by
// its machine's owner, on the page, and nothing here changes anything on ChatGPT.

import { gptLink } from "../../plugin/shared/chatgpt.ts";
import type { GptList, GptPage, GptSite } from "../../plugin/shared/chatgpt.ts";
import type { User } from "../accounts.ts";
import { inlineWeb } from "../artifact-web.ts";
import { accounts, blobs, relay } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { deviceFor, viewerName } from "../core/refs.ts";
import { signedOr428 } from "../core/commands.ts";
import type { Req, Res } from "../core/http.ts";
import type { Answer } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { appMade } from "./artifacts.ts";
import { blobOk } from "./groups.ts";
import { docIn, docsMade } from "./notes.ts";
import type { DocIn } from "./notes.ts";

const LIST_MS = 60e3;
const READ_MS = 5 * 60e3; // a page with many files
const HOSTS = new Set((process.env.AGENTBOOK_PICTURE_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));

type Failed = { error: string; status: number };
const failed = (r: unknown): r is Failed => !!r && typeof (r as { error?: unknown }).error === "string";
// One thing asked of the machine as its owner, signed when it takes that only so: what asks it (and what it answered), or
// null once the page has been told what to sign, or why not.
async function asking(req: Req, res: Res, D: Device, kind: string, args: Record<string, unknown>, wait: number): Promise<(<T>() => Promise<T | Failed>) | null> {
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off.`), null;
  const signed = await signedOr428(req, res, D, kind, args, { wait });
  if (signed === false) return null;
  const by = viewerName(req);
  return async <T>() => {
    const r = (await relay.command(D, kind, signed ? signed.envelope.args : args, { by, wait, signed })) as (T & Answer) | null;
    if (r?.queued) return { error: `${D.name} didn't answer in time: try again.`, status: 504 };
    return r?.error ? { error: r.error, status: r.status || 502 } : (r as T);
  };
}

route("POST", "/api/chatgpt", async (req, res) => {
  const b = await readBody<{ machine?: string }>(req);
  const D = deviceFor(req, b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can read their ChatGPT through that machine.");
  const ask = await asking(req, res, D, "chatgpt.list", {}, LIST_MS);
  if (!ask) return;
  const r = await ask<GptList>();
  if (failed(r)) return fail(res, r.status, r.error);
  ok(res, { items: Array.isArray(r.items) ? r.items : [], ...(r.why ? { why: r.why } : {}), ...(r.others ? { others: r.others } : {}) });
});

// What's being brought in now: a second click on one that is waits for the first.
const going = new Map<string, Promise<object>>();
route("POST", "/api/chatgpt/import", async (req, res) => {
  const b = await readBody<{ machine?: string; page?: unknown; site?: unknown }>(req);
  const D = deviceFor(req, b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can import from their ChatGPT through that machine.");
  const page = str(b.page, 300).trim();
  const site = str(b.site, 200).trim();
  if (!page === !site) return fail(res, 400, "Pick a page or a site.");
  const ask = await asking(req, res, D, page ? "chatgpt.page" : "chatgpt.site", page ? { page } : { site }, READ_MS);
  if (!ask) return;
  const key = `${req.user.id} ${D.id} ${page || site}`;
  const u = accounts.byId(req.user.id)!;
  const it = going.get(key) || (page ? ask<GptPage>().then((r) => (failed(r) ? r : pageIn(D, u, r))) : ask<GptSite>().then((r) => (failed(r) ? r : siteIn(D, u, r)))).finally(() => going.delete(key));
  going.set(key, it);
  const r = await it;
  if (failed(r)) return fail(res, r.status, r.error);
  ok(res, r);
});

async function pageIn(D: Device, u: User, got: GptPage): Promise<object> {
  const given = (Array.isArray(got.docs) ? got.docs : []).slice(0, 60);
  if (!given.length) return { error: "That page is empty.", status: 502 };
  const notes = (Array.isArray(got.notes) ? got.notes : []).map((n) => str(n, 400)).slice(0, 12);
  const docs: DocIn[] = [];
  const at = new Map(given.map((d, i) => [String(d.id), i]));
  for (const [i, d] of given.entries()) {
    // A value too big or odd for a figure here: the figure starts as it's made.
    let one = docIn(d, (sha) => blobOk(D, sha));
    if ("error" in one && d.states) one = docIn({ ...d, states: undefined }, (sha) => blobOk(D, sha));
    if ("error" in one) return one;
    // A figure's libraries, from the web: in the figure itself, since its frame loads nothing.
    for (const [name, f] of Object.entries(one.files)) {
      if (!/^text\/html/.test(f.type)) continue;
      const html = blobs.read(f.sha)?.toString("utf8") || "";
      if (!/https?:\/\//.test(html)) continue;
      const r = await inlineWeb(html, HOSTS);
      if (r.missed.length) notes.push(`The figure ${name} loads ${r.missed.slice(0, 3).map((x) => new URL(x.url).host).filter((x, j, all) => all.indexOf(x) === j).join(", ")} from the web as the figure runs. Figures here have no network, so that part stays blank.`);
      if (r.html !== html) one.files[name] = { ...f, ...((buf) => ({ sha: blobs.put(buf, u.id), size: buf.length }))(Buffer.from(r.html, "utf8")) };
    }
    const up = d.parent != null ? at.get(String(d.parent)) : undefined;
    docs.push({ ...one, ...(d.emoji ? { emoji: str(d.emoji, 16) } : {}), ...(d.guide ? { guide: String(d.guide) } : {}), from: gptLink(d.url), ...(i && up != null && up < i ? { parent: up } : i ? { parent: 0 } : {}) });
  }
  const { ids, comments } = docsMade(u, { user: u.username }, null, docs, given.flatMap((d, i) => (Array.isArray(d.comments) ? d.comments : []).map((c) => ({ ...c, tab: i }))), (text, all) => text.replace(/\]\(#\/chatgpt\/(page_[0-9a-f]+)\)/gi, (_, id) => ((i) => (i == null ? `](https://chatgpt.com/space/${id})` : `](#/notes/${all[i]})`))(at.get(id))));
  return { href: `#/notes/${ids[0]}`, docs: ids.length, comments, notes };
}

async function siteIn(D: Device, u: User, got: GptSite): Promise<object> {
  const files: Record<string, { sha: string }> = {};
  for (const [name, f] of Object.entries(got.files || {})) {
    const sha = String(f?.sha || "");
    if (!/^[0-9a-f]{64}$/.test(sha) || !blobOk(D, sha)) return { error: `agentbook doesn't have ${str(name, 80)}'s bytes yet: try again.`, status: 502 };
    files[name] = { sha };
  }
  const made = await appMade(u, files, { title: str(got.title, 120).trim() || "Untitled site", about: str(got.about, 600), from: gptLink(got.url) });
  if ("error" in made) return { error: made.error, status: 400 };
  const missed = made.web.missed.map((m) => m.url);
  return { href: `#/pages/${made.id}`, docs: 1, comments: 0, notes: [...(Array.isArray(got.notes) ? got.notes : []).map((n) => str(n, 400)), ...(missed.length ? [`Couldn't copy ${missed.slice(0, 3).join(", ")}${missed.length > 3 ? ` and ${missed.length - 3} more` : ""}, which the site loads from the web.`] : [])] };
}
