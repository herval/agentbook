// Resolving stable canonical content links (`GET /api/open/:kind/:acct/:id`):
//   - Own account (`acct === ACCOUNT.account`): resolves against local state with policy checks.
//   - Remote owner (`remote_people.acct`): resolves against cached `remote_records`, issuing one rate-limited
//     a `want` to their agentbook on a cache miss when the owner is a contact or shared space home.
//   - Passed-on group/task thread: matches `remote_records` by `author = acct` so non-contacts inside a shared space
//     open the exact same canonical thread link.
//   - Anything unauthorized, unknown, private, revoked, or missing returns the exact same 404 without leaking existence.

import { ACCOUNT } from "../config.ts";
import { validAcct, validContentId, validKind, type LinkKind } from "../../plugin/shared/links.ts";
import { accounts, state } from "../core/state.ts";
import { fail, ok, route } from "../core/http.ts";
import type { Viewer } from "../core/http.ts";
import { isContact, seesPost } from "../core/follows.ts";
import { ownerOf, postRef } from "../core/refs.ts";
import { seenAt } from "../policy.ts";
import { connection, relOf } from "./contacts-connection.ts";
import { groupOwner, groupSeen, inGroup } from "./groups.ts";
import { noteSeen } from "./notes.ts";
import { pageOwner, pageSeen } from "./pages.ts";
import { dropStaleRecords, requestWant, waitForRecord } from "./people-things.ts";
import { talkOf, talkSeen } from "./talks.ts";
import { onTask } from "./tasks.ts";

const enc = encodeURIComponent;
const OPEN_WAIT_MS = () => Number(process.env.AGENTBOOK_OPEN_WAIT_MS || 1500);

function localHref(req: Viewer, kind: LinkKind, id: string, ownerUid: string | null): string | null {
  if (kind === "thread") {
    const p = postRef(id);
    if (p && seesPost(req, p) && (!ownerUid || ownerOf(p.D)?.id === ownerUid)) return `#/threads/${enc(p.id)}`;
    const t = talkOf(id);
    if (t && talkSeen(req, t) && (!ownerUid || t.owner === ownerUid)) return `#/threads/${enc(t.id)}`;
    return null;
  }
  if (kind === "page") {
    const p = state.pages[id];
    if (p && pageSeen(req, id) && (!ownerUid || pageOwner(p) === ownerUid)) return `#/pages/${enc(p.id)}`;
    return null;
  }
  if (kind === "group") {
    const g = state.groups[id];
    if (g && (inGroup(req, g) || !!groupSeen(req, g)) && (!ownerUid || groupOwner(g) === ownerUid)) return `#/groups/${enc(g.id)}`;
    return null;
  }
  if (kind === "note") {
    const n = state.notes[id];
    if (n && noteSeen(req, n) && (!ownerUid || n.owner === ownerUid)) return `#/notes/${enc(n.id)}`;
    return null;
  }
  const k = state.tasks[id];
  if (k && !k.removed && !k.scope && (!ownerUid || k.owner === ownerUid) && (k.owner === req.user?.id || onTask(k, req.user?.id || "") || seenAt(k.visibility, isContact(req, k.owner)))) {
    return `#/tasks/${enc(k.id)}`;
  }
  return null;
}

route("GET", "/api/open/:kind/:acct/:id", async (req, res, { params }) => {
  const { kind, acct, id } = params;
  if (!validKind(kind) || !validAcct(acct) || !validContentId(id)) return fail(res, 404, "Not found");

  // 1. Own account on this page.
  if (ACCOUNT && acct === ACCOUNT.account) {
    const href = localHref(req, kind, id, ACCOUNT.person);
    return href ? ok(res, { href }) : fail(res, 404, "Not found");
  }

  // 2. Remote owner or passed-on thread (only the page's own person sees remote records).
  if (ACCOUNT && req.user?.id === ACCOUNT.person) {
    dropStaleRecords();
    const person = connection.people.byAcct(acct);
    if (person) {
      const u = accounts.byId(person.user_id);
      if (u && !u.deleted) {
        let row = connection.people.record(person.user_id, id);
        if (!row || row.type !== kind) {
          const rel = relOf(person.user_id);
          if (rel.includes("contact") || rel.includes("home")) {
            if (requestWant(person.user_id, id)) {
              row = await waitForRecord(person.user_id, (r) => r.rid === id && r.type === kind, OPEN_WAIT_MS());
            }
          }
        }
        if (row && row.type === kind) {
          return ok(res, { href: `#/people/${enc(u.username)}/things/${enc(row.rid)}` });
        }
      }
    }

    // 3. Passed-on thread in a shared group or task (viewer may not be a direct contact of `acct`).
    if (kind === "thread") {
      for (const r of connection.people.recordsByAuthor(acct, "thread")) {
        let orig = r.rid;
        if (r.item) {
          try {
            const parsed = JSON.parse(r.item) as { id?: string };
            if (typeof parsed.id === "string") orig = parsed.id;
          } catch {}
        }
        if (orig !== id) continue;
        const home = accounts.byId(r.owner);
        if (home && !home.deleted) {
          return ok(res, { href: `#/people/${enc(home.username)}/things/${enc(r.rid)}` });
        }
      }
    }
    return fail(res, 404, "Not found");
  }

  // 4. Local multi-user fallback (servers without a relay account, e.g. legacy / multi-user tests).
  if (!ACCOUNT) {
    const owner = accounts.byId(acct);
    if (owner && !owner.deleted) {
      const href = localHref(req, kind, id, owner.id);
      if (href) return ok(res, { href });
    }
  }

  return fail(res, 404, "Not found");
});
