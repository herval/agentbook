import { accounts, commit } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { pushLive } from "../core/services.ts";
import { addedFor, viewForReq } from "./views.ts";

// Pins are each person's own: pin any post you can see.
// The bell opened: its news and what someone put you in until now are seen (addedFor): off its count, still listed.
route("POST", "/api/bell/seen", (req, res) => {
  if (!req.user) return fail(res, 403, "A person opens the bell, not a machine.");
  if (addedFor(req).some((x) => !x.seen)) commit({ t: "bell.seen", user: req.user.id });
  ok(res);
});
// Clear notifications: all of them until now are off the bell, on every device of theirs. What waits on them (Needs
// you) stays.
route("POST", "/api/bell/clear", (req, res) => {
  if (!req.user) return fail(res, 403, "A person clears the bell, not a machine.");
  if (addedFor(req).length) commit({ t: "bell.clear", user: req.user.id });
  ok(res);
});
// A line taken off the bell, on every device of theirs: `key` is which (a routine by its id, a question as q:<id>,
// news and what someone put them in as new:…, as the page names them), `at` when what it says happened. What
// it's about stays as it is (a routine failed on its page, a question open on its thread), and the same thing happening
// later is on the bell again. A thread that ended asking is dismissed on the thread itself (/api/sessions/:id/flag).
route("POST", "/api/bell/dismiss", async (req, res) => {
  if (!req.user) return fail(res, 403, "A person dismisses it, not a machine.");
  const b = await readBody<{ key?: string; at?: string }>(req);
  const key = str(b.key, 600);
  if (!key) return fail(res, 400, "Which line?");
  commit({ t: "bell.dismiss", user: req.user.id, key, failed: str(b.at, 40) || "" });
  ok(res);
});
// What a pipeline's steps ask shows on their run, and is read there with that.
const withSteps = (v: ReturnType<typeof viewForReq>, ids: string[]): string[] => {
  const runs = new Set(v.sessions.filter((s) => s.pipeline && ids.includes(s.id)).map((s) => s.id));
  return runs.size ? [...new Set([...ids, ...v.sessions.filter((s) => s.unread && runs.has(s.under || s.started_from)).map((s) => s.id)])] : ids;
};
route("POST", "/api/threads/:id/read", (req, res, { params }) => {
  if (!req.user) return fail(res, 403, "Sign in to mark threads read.");
  const id = str(params.id, 200);
  const v = viewForReq(req);
  const all = [...v.sessions, ...(v.talks || [])] as { id: string; notable_at?: string | null }[];
  if (!all.some((x) => x.id === id)) return fail(res, 404, "No such thread");
  const now = new Date().toISOString();
  for (const post of withSteps(v, [id])) {
    const { notable_at } = all.find((x) => x.id === post);
    commit({ t: "thread.read", user: req.user.id, post, ...(notable_at && notable_at > now ? { at: notable_at } : {}) });
  }
  pushLive();
  ok(res);
});
route("POST", "/api/threads/:id/unread", (req, res, { params }) => {
  if (!req.user) return fail(res, 403, "Sign in to mark threads unread.");
  const id = str(params.id, 200);
  const v = viewForReq(req);
  if (!v.sessions.some((x) => x.id === id) && !(v.talks || []).some((x) => x.id === id)) return fail(res, 404, "No such thread");
  commit({ t: "thread.unread", user: req.user.id, post: id });
  pushLive();
  ok(res);
});
route("POST", "/api/feed/read-all", async (req, res) => {
  if (!req.user) return fail(res, 403, "Sign in to mark threads read.");
  const b = await readBody<{ posts?: unknown[] }>(req);
  const v = viewForReq(req);
  const all = [...v.sessions, ...(v.talks || [])] as { id: string; unread?: boolean; effective?: string; notable_at?: string | null }[];
  const posts = Array.isArray(b.posts)
    ? withSteps(v, b.posts.filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, 500))
    : all.filter((s) => s.unread && s.effective !== "needs").map((s) => s.id);
  if (posts.length) {
    const postSet = new Set(posts);
    let maxAt = new Date().toISOString();
    for (const s of all) if (postSet.has(s.id) && s.notable_at && s.notable_at > maxAt) maxAt = s.notable_at;
    commit({ t: "thread.read_all", user: req.user.id, posts, at: maxAt });
    pushLive();
  }
  ok(res, { count: posts.length });
});
route("POST", "/api/pins", async (req, res) => {
  const b = await readBody<{ post?: string; pinned?: boolean }>(req);
  const id = str(b.post, 200);
  const v = viewForReq(req);
  const s = v.sessions.find((x) => x.id === id) || (v.talks || []).find((x) => x.id === id);
  if (!s) return fail(res, 404, "No such thread");
  if (b.pinned !== false && s.archived) return fail(res, 409, "It's archived: bring it back to pin it.");
  accounts.pin(req.user.id, id, b.pinned !== false);
  pushLive();
  ok(res);
});
// So are follows: follow any page you can see, and it shows on your feed.
route("POST", "/api/follows", async (req, res) => {
  const b = await readBody<{ page?: string; followed?: boolean }>(req);
  const id = str(b.page, 200);
  if (!viewForReq(req).pages.some((p) => p.id === id)) return fail(res, 404, "No such page");
  accounts.follow(req.user.id, id, b.followed !== false);
  pushLive();
  ok(res);
});
