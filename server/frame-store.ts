// localStorage and sessionStorage for what agentbook frames (an app, a canvas's screens, a live block). Each runs in a
// sandboxed frame, which belongs to no site: there the browser's own throw as soon as they're read, and code that
// doesn't expect that stops. These stand in for them, and for document.cookie, where the browser's throw.
//
// - What's kept is there before the frame's first script: agentbook's page gives it as the frame's name (window.name),
//   the one thing a page can hand a frame that it reads without waiting. It's taken off the name at once, and put back
//   as the document is left, so the next one in the same frame (a link to another of its files) has it.
// - Each change goes to agentbook's page ({ type: "store", area, key, value }), which keeps it in this browser for who's
//   looking (web/lib/frame-store.ts). sessionStorage lasts as long as agentbook's tab. With no page of agentbook's around it
//   (opened alone in a tab, or in a look at it), both last as long as the document.
// - A frame inside it (a canvas's screens) shares them: a script that makes one gets it with its name on (a name given
//   to a frame already in the page comes too late for its first script), its changes pass through here, and the others
//   hear of each as a `storage` event, as documents of one site do. One written in the HTML starts with nothing.
//
// 5 MB each, as in a browser. Cookies are the document's alone. It's collapsed to one line as it's put in a page
// (./page-frame.ts), so no line has a comment and each statement ends itself.

import { STORE_BYTES, STORE_NAME } from "../plugin/shared/frame-store.ts";

export const STORE_JS = `(() => {
  const up = parent;
  const NAME = "${STORE_NAME}";
  let given = {};
  try { if (window.name.startsWith(NAME)) { given = JSON.parse(window.name.slice(NAME.length)) || {}; window.name = ""; } } catch {}
  const areas = {};
  const tell = (area, key, value) => up.postMessage({ agentbook: 1, type: "store", area, key, value }, "*");
  const others = (m, but) => { for (let i = 0; i < frames.length; i++) if (frames[i] !== but) frames[i].postMessage({ ...m, agentbook: 1, type: "stored" }, "*"); };
  const make = (area) => {
    const kept = new Map(Object.entries(given[area] || {}).map(([k, v]) => [k, String(v)]));
    let size = 0;
    for (const [k, v] of kept) size += k.length + v.length;
    const put = (k, v) => {
      const was = kept.get(k);
      const next = size + (v === null ? 0 : k.length + v.length) - (was === undefined ? 0 : k.length + was.length);
      if (next > ${STORE_BYTES} && next > size) throw new DOMException("What it keeps is full: 5 MB.", "QuotaExceededError");
      size = next;
      if (v === null) kept.delete(k); else kept.set(k, v);
      return was === undefined ? null : was;
    };
    const change = (k, v) => { const was = put(k, v); if (was === v) return; tell(area, k, v); others({ area, key: k, value: v }); };
    const none = () => { if (!kept.size) return; kept.clear(); size = 0; tell(area, null, null); others({ area, key: null, value: null }); };
    const heard = (k, v) => {
      let was = null;
      if (k === null) { kept.clear(); size = 0; } else { try { was = put(k, v); } catch { return; } }
      dispatchEvent(new StorageEvent("storage", { key: k, oldValue: was, newValue: v, url: location.href }));
    };
    const api = {
      getItem: (k) => { const v = kept.get(String(k)); return v === undefined ? null : v; },
      setItem: (...a) => { if (a.length < 2) throw new TypeError("setItem takes a key and a value."); change(String(a[0]), String(a[1])); },
      removeItem: (k) => change(String(k), null),
      clear: none,
      key: (i) => { const k = [...kept.keys()][Number(i) || 0]; return k === undefined ? null : k; },
    };
    const it = new Proxy(Object.create(Storage.prototype), {
      get: (t, k) => (k === "length" ? kept.size : typeof k === "symbol" ? t[k] : Object.hasOwn(api, k) ? api[k] : kept.has(k) ? kept.get(k) : Object.prototype[k]),
      set: (t, k, v) => { if (typeof k === "symbol") return false; change(k, String(v)); return true; },
      has: (t, k) => kept.has(k) || k in t,
      deleteProperty: (t, k) => { if (typeof k !== "symbol") change(k, null); return true; },
      ownKeys: () => [...kept.keys()],
      getOwnPropertyDescriptor: (t, k) => (kept.has(k) ? { value: kept.get(k), writable: true, enumerable: true, configurable: true } : undefined),
      defineProperty: (t, k, d) => { if (typeof k === "symbol" || !("value" in d)) return false; change(k, String(d.value)); return true; },
    });
    areas[area] = { it, heard, all: () => Object.fromEntries(kept) };
  };
  for (const [name, area] of [["localStorage", "local"], ["sessionStorage", "session"]]) {
    try { window[name].length; } catch { make(area); Object.defineProperty(window, name, { configurable: true, enumerable: true, get: () => areas[area].it }); }
  }
  try { document.cookie; } catch {
    const jar = new Map();
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => [...jar].map(([k, v]) => (k ? k + "=" + v : v)).join("; "),
      set: (text) => {
        const [pair, ...rest] = String(text).split(";");
        const at = pair.indexOf("=");
        const k = at < 0 ? "" : pair.slice(0, at).trim();
        const says = (name) => (rest.find((x) => x.trim().toLowerCase().startsWith(name + "=")) || "").split("=").slice(1).join("=").trim();
        const age = says("max-age");
        const until = says("expires");
        if ((age && Number(age) <= 0) || (!age && until && Date.parse(until) <= Date.now())) jar.delete(k); else jar.set(k, pair.slice(at + 1).trim());
      },
    });
  }
  if (!areas.local && !areas.session) return;
  const name = () => NAME + JSON.stringify(Object.fromEntries(Object.entries(areas).map(([a, x]) => [a, x.all()])));
  for (const on of ["beforeunload", "pagehide"]) addEventListener(on, () => { window.name = name(); });
  addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.agentbook !== 1 || !areas[m.area] || !(m.key === null || typeof m.key === "string") || !(m.value === null || typeof m.value === "string")) return;
    if (m.type === "stored" && e.source === up) { areas[m.area].heard(m.key, m.value); others({ area: m.area, key: m.key, value: m.value }); return; }
    if (m.type !== "store") return;
    for (let i = 0; i < frames.length; i++) if (frames[i] === e.source) { areas[m.area].heard(m.key, m.value); tell(m.area, m.key, m.value); others({ area: m.area, key: m.key, value: m.value }, e.source); return; }
  });
  const created = Document.prototype.createElement;
  Document.prototype.createElement = function (...a) { const el = created.apply(this, a); if (el.localName === "iframe") el.name = name(); return el; };
})();`;
