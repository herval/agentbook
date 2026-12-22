// An app's `window.relic` (Open Relics 1.0, plugin/shared/relic.ts) and `window.claude` (design/unified-artifacts.md,
// "App"): `await relic.use(name)` gives its page an ability, or null when there isn't one, which a page has to expect.
// window.claude is claude.ai's contract, so a page made there runs as it is, in our own code. The two differ in what an
// error's code is called, and relic has what window.agentbook does besides (data, on, query, ask, open: page-frame.ts).
// What each answers is server/api/app-data.ts's, as whoever is looking.
//
// - db: rows by their path. db.doc("tasks/t1").get(), set(), update(), delete(), onSnapshot(fn, onError), acquire();
//   db.collection("tasks").where().orderBy().limit().get() and onSnapshot(), doc(), add().
// - user: id(), me(), isOwner(), canEdit(), can(name), profiles(ids), search(text), name(), avatarUrl(), email().
// - self (or artifact, as claude.ai has it): publish(html or files), metadata(links).
// - assets: upload(blob), list(), delete(id). downloads: save({ filename, data }).
//
// The frame has no network but its own files, so each call goes as a message to agentbook's page ({ type: "use", id, op,
// args }), which answers ({ type: "used", id, value or error }) and says when rows changed ({ type: "changed", at }). A
// screen inside a canvas asks the viewer it's in, whose own copy of this passes it up and the answer back down. With no
// page of agentbook's around it (opened alone in a tab, a contact's app), nothing answers: every ability is null.
// What's listened to is asked again as rows change, and only the rows changed since come back (app-rows.ts, rowsMark).
// A look at it (ab_artifact_check: `look`) asks the server by its link, which tries it on a copy of the rows. A
// dashboard's runtime (web/dash/main.ts) makes its calls the same way, by `agentbookFrame`.
//
// It's collapsed to one line as it's put in a page (page-frame.ts), so no line has a comment and each statement ends
// itself.

import { rowsMark } from "../plugin/shared/app-rows.ts";
import { RELIC_CODES } from "../plugin/shared/relic.ts";

export const CLAUDE_BRIDGE_JS = `(() => {
  const look = false;
  const alone = !look && /[?&]alone=1(&|$)/.test(location.search);
  const top = parent;
  const own = location.pathname.split("/").slice(0, 4).join("/") + "/";
  const waiting = new Map();
  const relayed = new Map();
  const failed = (code, message, more) => Object.assign(new Error(message || code), { code }, more || {});
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => "0123456789abcdefghijklmnopqrstuv"[b & 31]).join("") + Date.now().toString(32).slice(-5);
  const ask = (op, args, ms) => new Promise((resolve, reject) => {
    if (alone) { reject(failed("not_granted", "It's open by itself here: open it in agentbook for this.")); return; }
    const id = newId();
    const t = setTimeout(() => { waiting.delete(id); reject(failed("unavailable", "agentbook didn't answer.")); }, ms || 30000);
    const answer = (m) => { clearTimeout(t); waiting.delete(id); if (m.error) { const { code, message, ...more } = m.error; reject(failed(code, message, more)); } else resolve(m.value); };
    waiting.set(id, answer);
    if (look) { fetch(own + "_use?q=" + encodeURIComponent(JSON.stringify({ op, args }))).then((r) => r.json()).then(answer, () => answer({ error: { code: "unavailable", message: "It couldn't ask." } })); return; }
    try { top.postMessage({ relic: 1, agentbook: 1, type: "use", id, op, args }, "*"); } catch (e) { answer({ error: { code: "invalid_argument", message: String(e && e.message) } }); }
  });
  const freeze = (v) => { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) freeze(v[k]); } return v; };
  const subs = new Set();
  let watched = false;
  const kick = (cols) => { for (const s of subs) if (!cols || cols.includes(s.col)) s.run(); };
  setInterval(() => { if (subs.size && document.visibilityState !== "hidden") kick(); }, 30000);

  const abilities = (named) => {
    const fail = (code, message, more) => failed(named(code, ""), message, more);
    const call = (op, args, ms) => ask(op, args, ms).catch((e) => { e.code = named(e.code, op); throw e; });
    const plain = (v) => { try { const t = JSON.stringify(v); if (t !== undefined) return JSON.parse(t); } catch (e) { throw fail("invalid_argument", "That isn't plain JSON: " + e.message); } throw fail("invalid_argument", "A row is a JSON object."); };
    const META = Object.freeze({ fromCache: false, hasPendingWrites: false });
    const snapOf = (cache, id, row) => {
      const had = cache.get(id);
      if (!row) { cache.delete(id); return had && !had.snap.exists ? had.snap : Object.freeze({ id, exists: false, data: () => undefined, metadata: META }); }
      if (had && had.rev === row.rev) return had.snap;
      const body = freeze(row.data);
      const snap = Object.freeze({ id, exists: true, data: () => body, metadata: META });
      cache.set(id, { rev: row.rev, snap });
      return snap;
    };
    const listOf = (cache, rows, was) => {
      const docs = Object.freeze(rows.map((r) => snapOf(cache, r.id, r)));
      const before = was ? was.docs : [];
      if (was && before.length === docs.length && docs.every((d, i) => d === before[i])) return was;
      const ids = new Set(docs.map((d) => d.id));
      for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
      const at = new Map(before.map((d, i) => [d.id, i]));
      const changes = before.map((d, i) => ({ type: "removed", doc: d, oldIndex: i, newIndex: -1 })).filter((c) => !ids.has(c.doc.id));
      docs.forEach((d, i) => { if (!at.has(d.id)) changes.push({ type: "added", doc: d, oldIndex: -1, newIndex: i }); else if (before[at.get(d.id)] !== d) changes.push({ type: "modified", doc: d, oldIndex: at.get(d.id), newIndex: i }); });
      return Object.freeze({ docs, size: docs.length, empty: !docs.length, metadata: META, docChanges: () => changes.slice() });
    };
    const rowsMark = ${String(rowsMark)};
    const since = (args) => {
      let held = null;
      const ask = () => (held ? { ...args, since: held.rev, mark: rowsMark(held.ids) } : { ...args, since: 0 });
      const take = (v) => {
        const known = held && held.rev <= v.rev ? held.rows : new Map();
        const ids = v.ids || (held ? held.ids : v.rows.map((r) => r.id));
        const rows = new Map();
        for (const r of v.rows) known.set(r.id, r);
        for (const id of ids) if (known.has(id)) rows.set(id, known.get(id));
        if (rows.size !== ids.length) { held = null; return null; }
        held = { rev: v.rev, ids, rows };
        return [...rows.values()];
      };
      return { ask, take };
    };
    const listen = (op, args, col, make, next, error) => {
      if (typeof next !== "function") throw new TypeError("onSnapshot takes a function.");
      const s = { col, on: true, busy: false, again: false, last: null };
      const stop = () => { s.on = false; subs.delete(s); };
      const broke = (e) => { stop(); if (typeof error === "function") error({ code: e.code, message: e.message }); else reportError(e); };
      if (subs.size >= 64) { s.on = false; queueMicrotask(() => broke(fail("resource_exhausted", "64 listeners at most."))); return stop; }
      s.run = async () => {
        if (s.busy) { s.again = true; return; }
        s.busy = true;
        try {
          do {
            s.again = false;
            const v = await call(op, args());
            if (!s.on) return;
            const r = make(v, s.last);
            if (r === undefined) { s.again = true; continue; }
            if (r === s.last) continue;
            s.last = r;
            try { next(r); } catch (e) { reportError(e); }
          } while (s.again && s.on);
        } catch (e) {
          if (!s.on) return;
          if (e.code === "unavailable" || (e.code === "resource_exhausted" && s.last)) setTimeout(() => s.on && s.run(), 2000 + Math.random() * 3000);
          else broke(e);
        } finally { s.busy = false; }
      };
      subs.add(s);
      if (!watched) { watched = true; call("db.watch", {}).catch(() => { watched = false; }); }
      s.run();
      return stop;
    };
    const SEG = /^[A-Za-z0-9_\\-.~:@+]{1,200}$/;
    const pathOf = (path, rows) => {
      const what = rows ? "document" : "collection";
      if (typeof path !== "string") throw new TypeError("A " + what + "'s path is a string, not " + (path && typeof path.then === "function" ? "a promise: await it first." : typeof path + "."));
      const parts = path.split("/");
      if (path.length > 1000 || parts.length > 16) throw new TypeError("That path is too long: 16 segments and 1000 characters at most.");
      if (parts.some((x) => !SEG.test(x) || x === "." || x === "..")) throw new TypeError('"' + path + '" is not a path: each segment is letters, digits and _ - . ~ : @ +');
      if ((parts.length % 2 === 0) !== rows) throw new TypeError('"' + path + '" has ' + parts.length + " segments: a " + what + "'s path has an " + (rows ? "even" : "odd") + " number.");
      return path;
    };
    const wrote = (col) => (r) => { kick([col]); return r; };
    const rowRef = (given) => {
      const path = pathOf(given, true);
      const col = path.slice(0, path.lastIndexOf("/"));
      const id = path.slice(col.length + 1);
      const write = async (op, data) => { await call(op, data === undefined ? { path } : { path, data }); kick([col]); };
      return Object.freeze({
        id, path,
        get: () => call("db.get", { path }).then((r) => snapOf(new Map(), id, r)),
        set: async (data) => write("db.set", plain(data)),
        update: async (data) => write("db.update", plain(data)),
        delete: () => write("db.delete"),
        acquire: async (o) => call("db.acquire", { ...(o && o.data !== undefined ? { data: plain(o.data) } : {}), path, holder: o && o.holder, ttlMs: o && o.ttlMs }).then(wrote(col)),
        onSnapshot: (next, error) => { const cache = new Map(); let at = 0; return listen("db.get", () => ({ path, since: at }), col, (r, was) => { if (r && r.same) return was; at = r ? r.rev : 0; const s = snapOf(cache, id, r); return was && !was.exists && !s.exists ? was : s; }, next, error); },
        collection: (sub) => listRef(path + "/" + sub),
      });
    };
    const query = (path, q) => ({
      where: (field, op, value) => Object.freeze(query(path, { ...q, where: [...q.where, [field, op, value === undefined ? null : value]] })),
      orderBy: (field, dir) => Object.freeze(query(path, { ...q, order: [field, dir || "asc"] })),
      limit: (n) => Object.freeze(query(path, { ...q, limit: n })),
      get: async () => call("db.query", plain({ ...q, path })).then((r) => listOf(new Map(), r.rows, null)),
      onSnapshot: (next, error) => { const cache = new Map(); const part = since(plain({ ...q, path })); return listen("db.query", part.ask, path, (r, was) => { const rows = part.take(r); return rows ? listOf(cache, rows, was) : undefined; }, next, error); },
    });
    const listRef = (given) => {
      const path = pathOf(given, false);
      const doc = (id) => rowRef(path + "/" + (id === undefined ? newId() : id));
      return Object.freeze({ ...query(path, { where: [] }), path, doc, add: async (data) => { const ref = doc(); await ref.set(data); return ref; } });
    };

    const bytes = async (x) => {
      const of = x && typeof x === "object" && !(x instanceof Blob) && "content" in x ? x.content : x;
      const buf = of instanceof Blob ? await of.arrayBuffer() : of instanceof ArrayBuffer || ArrayBuffer.isView(of) ? of : typeof of === "string" ? new TextEncoder().encode(of) : null;
      if (!buf) throw fail("invalid_content", "A file's content is text or a Blob.");
      return new Blob([buf]);
    };
    const addressed = (a) => Object.freeze({ ...a, url: own + "_blob/" + a.id });
    const make = {
      db: () => ({ doc: rowRef, collection: listRef }),
      user: (v) => {
        const me = Object.freeze(v.me);
        const people = new Map([[me.id, me]]);
        const is = (x) => Object.freeze({ guest: false, roles: null, ...x });
        people.set(me.id, is({ id: me.id, name: me.name, avatarUrl: me.avatarUrl, color: me.color, email: null, isMe: true }));
        const profiles = async (ids) => {
          const list = [...new Set((typeof ids === "string" ? [ids] : Array.from(ids || [])).map(String))];
          const ask = list.filter((id) => !people.has(id));
          for (let i = 0; i < ask.length; i += 500) try { for (const [id, x] of Object.entries(await call("user.profiles", { ids: ask.slice(i, i + 500) }))) people.set(id, is(x)); } catch {}
          return Object.fromEntries(list.map((id) => [id, people.get(id) || is({ ...v.nobody, id })]));
        };
        let turn = 0;
        let last = Promise.resolve([]);
        return {
          id: async () => me.id, me: async () => me, name: async () => me.name, avatarUrl: async () => me.avatarUrl, email: async () => null,
          isOwner: async () => me.isOwner, canEdit: async () => me.canEdit, can: async (name) => v.can[name] === true,
          profiles,
          search: (q) => { const n = ++turn; last = new Promise((r) => setTimeout(r, 120)).then(() => (n === turn ? call("user.search", { q: String(q == null ? "" : q) }).then((l) => l.map((x) => { people.set(x.id, is(x)); return people.get(x.id); }), () => []) : last)); return last; },
        };
      },
      artifact: () => ({
        publish: async (x) => {
          if (typeof x === "string") return call("artifact.publish", { html: x }, 120000);
          if (!x || typeof x !== "object") throw fail("invalid_content", "publish takes the page's HTML, or its files by path.");
          const files = {};
          for (const [path, f] of Object.entries(x)) files[path] = f === null ? null : { ...(f && typeof f === "object" && "ifMatch" in f ? { ifMatch: f.ifMatch } : {}), ...(f && f.delete === true ? { delete: true } : { blob: await bytes(f) }) };
          return call("artifact.publish", { files }, 120000);
        },
        metadata: async (refs) => { const list = Array.from(refs || [], String); try { return await call("artifact.metadata", { refs: list }); } catch { return Object.fromEntries(list.map((r) => [r, { id: "", title: "", type: null }])); } },
        edit: async () => { throw fail("not_granted", "Use publish."); },
        sync: async (fn) => { await fn(); },
      }),
      assets: () => ({
        upload: async (blob, o) => { if (!(blob instanceof Blob) || !blob.size) throw fail("invalid_request", "upload takes a Blob or a File with something in it."); return addressed(await call("assets.upload", { blob, type: String((o && o.type) || blob.type || "") }, 120000)); },
        list: async () => { const r = await call("assets.list", {}); return { assets: r.assets.map(addressed), usage: r.usage }; },
        delete: (ref) => call("assets.delete", { id: String(ref || "") }),
      }),
      downloads: () => ({
        save: async (o) => {
          const d = o && o.data;
          const blob = d instanceof Blob ? d : typeof d === "string" || d instanceof ArrayBuffer || ArrayBuffer.isView(d) ? new Blob([d]) : null;
          if (!o || typeof o.filename !== "string" || !blob || !blob.size) throw fail("bad_request", "save takes { filename, data }: text, a Blob or bytes, with something in it.");
          if (o.request !== undefined) throw fail("request_unknown", "agentbook asked for no export.");
          return call("downloads.save", { filename: o.filename, blob }, 180000);
        },
      }),
    };
    const made = {};
    const use = (name) => {
      const n = name === "self" ? "artifact" : String(name);
      if (!Object.hasOwn(make, n)) return Promise.resolve(null);
      if (!made[n]) made[n] = call("use", { name: n }, 10000).then((v) => (v ? Object.freeze(make[n](v)) : null), () => null);
      return made[n];
    };
    return use;
  };
  const codes = ${JSON.stringify(RELIC_CODES)};
  window.claude = Object.freeze({ use: abilities((code, op) => (code === "not_granted" && op.startsWith("db.") ? "invalid_argument" : code)) });
  window.relic = Object.freeze(Object.defineProperties({ use: abilities((code) => codes[code] || code) }, Object.getOwnPropertyDescriptors(window.agentbook)));
  Object.defineProperty(window, "agentbookFrame", { value: Object.freeze({ call: ask, own, look }) });

  addEventListener("message", (e) => {
    const m = e.data;
    if (!m || (m.relic !== 1 && m.agentbook !== 1)) return;
    if (e.source === top) {
      if (m.type === "used") {
        const mine = waiting.get(m.id);
        if (mine) return mine(m);
        const to = relayed.get(m.id);
        relayed.delete(m.id);
        if (to) to.postMessage(m, "*");
      }
      if (m.type === "changed") {
        kick(m.at);
        for (let i = 0; i < frames.length; i++) frames[i].postMessage(m, "*");
      }
      return;
    }
    if (m.type !== "use" || typeof m.id !== "string") return;
    for (let i = 0; i < frames.length; i++) if (frames[i] === e.source) { relayed.set(m.id, e.source); top.postMessage({ relic: 1, agentbook: 1, type: "use", id: m.id, op: m.op, args: m.args }, "*"); return; }
  });

  const BLOB = /^\\/_blob\\/[\\w-]{1,64}$/;
  const at = (url) => (typeof url === "string" && BLOB.test(url) ? own + url.slice(1) : url);
  const mend = (el) => { for (const a of ["src", "href", "poster"]) { const v = el.getAttribute(a); if (v && BLOB.test(v)) el.setAttribute(a, at(v)); } };
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes") mend(m.target);
      for (const n of m.addedNodes) if (n.nodeType === 1) { mend(n); for (const el of n.querySelectorAll("[src],[href],[poster]")) mend(el); }
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "href", "poster"] });
  const fetched = window.fetch;
  window.fetch = (url, o) => fetched(at(url), o);
})();`;
