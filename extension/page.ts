// This function is serialized by chrome.scripting and runs in the isolated
// world of the selected document. Keep every dependency inside the function.
import type { BrowserAction } from "../plugin/shared/browser.ts";

export type Target = { ref: string; kind: string; label: string; link?: string; replaces?: boolean };
export type PageOp = {
  op: "pick" | "cancel" | "preview" | "run" | "clear";
  url: string;
  scope: string;
  command?: BrowserAction;
  ticket?: string;
  embedded?: boolean;
  until?: number;
};
export interface PageResult {
  error?: string;
  target?: Target;
  text?: string;
  next?: number;
  controls?: Target[];
  done?: boolean;
}

export async function onPage(input: PageOp): Promise<PageResult> {
  const { op, url, scope, command, ticket } = input;
  const changed = { error: "Page changed. Read the tab again." };
  type RecordOfNode = { element: HTMLElement; signature: string };
  type State = {
    scope: string;
    url: string;
    refs: Map<string, RecordOfNode>;
    ids: WeakMap<HTMLElement, string>;
    picking?: () => void;
    approved?: { ticket: string; element: HTMLElement; value: string };
    notice?: HTMLElement;
    outline?: HTMLElement;
  };
  // One for each panel at work here: a thread reading the page leaves another's refs and selection alone.
  const isolated = globalThis as typeof globalThis & { bookStates?: Map<string, State> };
  const states = isolated.bookStates ??= new Map<string, State>();
  const last = states.get(scope);
  function clear(s: State) {
    s.picking?.();
    s.notice?.remove();
    s.outline?.remove();
    states.delete(s.scope);
  }
  if (op === "clear" || op === "cancel") {
    if (last?.scope === scope) op === "clear" ? clear(last) : last.picking?.();
    return { done: true };
  }
  if (location.href !== url || (window !== top) !== !!input.embedded || !document.body || !/^https?:$/.test(location.protocol)) return changed;
  if (input.until && Date.now() >= input.until) return { error: "Unattended access expired." };
  for (const s of states.values()) if (s.url !== url) clear(s);
  const state: State = states.get(scope) || { scope, url, refs: new Map(), ids: new WeakMap() };
  // A panel that closed without a word leaves its own behind.
  if (!states.has(scope) && states.size >= 12) clear(states.values().next().value!);
  states.set(scope, state);
  const controls = 'a[href],button,textarea,input,select,[contenteditable="true"],[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="menuitem"],[role="switch"]';
  const skip = 'script,style,noscript,template,iframe,object,embed,canvas,svg,[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive]';
  const sensitive = /password|passcode|passwd|secret|one.?time|otp|token|api.?key|cc-|cvc|cvv|credit.?card|card.?number|security.?code|social.?security|\bssn\b|private.?key|recovery.?code|seed.?phrase/i;
  if (input.embedded && (innerHeight < 2 || innerWidth < 2)) return { error: "Frame has no visible viewport." };
  const mask = (s: string) => s.replace(/(?:Bearer\s+\S+|(?:sk-|gh[pousr]_|xox[baprs]-|eyJ)[\w.-]{12,}|[\w-]{40,}|(?:\d[ -]?){14,19})/gi, "[redacted]");
  const short = (s: string) => mask(s.replace(/\s+/g, " ").trim().slice(0, 180));
  const field = (e: HTMLElement) => e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement;
  const privateField = (e: HTMLElement) => {
    if (e.closest(skip)) return true;
    if (e instanceof HTMLInputElement && !["text", "email", "search", "url", "tel", "button", "submit", "radio", "checkbox"].includes(e.type)) return true;
    if (!field(e) && !e.isContentEditable && !e.matches('[role="textbox"]')) return false;
    return sensitive.test([e.id, "name", "autocomplete", "placeholder", "aria-label"].map((k, i) => i ? e.getAttribute(k) : k).join(" ") + " " + (field(e) ? e.labels?.[0]?.innerText || "" : ""));
  };
  function visible(e: HTMLElement) {
    if (!e.isConnected || !e.getClientRects().length || e.closest(skip)) return false;
    const s = getComputedStyle(e);
    return s.display !== "none" && s.visibility === "visible" && s.opacity !== "0" && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }
  // Read rendered text nodes. Exclude editable content, form values and the
  // extension's own overlays. Never read cookies, storage, raw HTML or frames.
  function rendered(root: HTMLElement, limit: number) {
    const parts: string[] = [];
    let length = 0, count = 0;
    const tree = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = tree.nextNode(); n && length < limit && count++ < 60_000; n = tree.nextNode()) {
      const e = n.parentElement;
      if (!e || e.closest('input,textarea,select,[role="textbox"],[contenteditable]') || e === state.notice || !visible(e)) continue;
      const t = n.textContent?.trim();
      if (!t) continue;
      const part = t.slice(0, limit - length);
      parts.push(part);
      length += part.length + 1;
    }
    return mask(parts.join("\n"));
  }
  function label(e: HTMLElement) {
    const plain = e instanceof HTMLInputElement && /^(submit|button)$/.test(e.type) ? e.value :
      field(e) ? (e.labels?.[0] && rendered(e.labels[0], 180)) || e.placeholder :
      !e.isContentEditable && !(e instanceof HTMLSelectElement) ? rendered(e, 240) : "";
    return short(e.getAttribute("aria-label") || plain || e.getAttribute("title") || e.getAttribute("name") || e.localName);
  }
  const kind = (e: HTMLElement) => e.getAttribute("role") || (e instanceof HTMLInputElement ? e.type : e.isContentEditable ? "textbox" : e.localName);
  const link = (e: HTMLElement) => e.closest("a[href]") as HTMLAnchorElement | null;
  function needsReview(e: HTMLElement) {
    const a = link(e);
    let path = a?.pathname || "";
    try { path = decodeURIComponent(path); } catch { return true; }
    const description = [label(e), e.id, e.getAttribute("name"), e.getAttribute("title"), path].join(" ");
    return sensitive.test(description) || /send|publish|post\b|submit|delete|remove|erase|discard|destroy|upload|download|share|save|accept|confirm|subscribe|cancel|revoke|connect|purchase|payment|checkout|order\b|buy\b|pay\b|transfer|sign[\s_-]*(in|out|up)|log[\s_-]*(in|out)|authorize|approve|invite|password|account|security/i.test(description);
  }
  function signature(e: HTMLElement) {
    const form = e.closest("form");
    return JSON.stringify([kind(e), label(e), e.getAttribute("type"), e.getAttribute("name"), link(e)?.href, form?.action, form?.method, e.getAttribute("formaction"), e.getAttribute("formmethod")]);
  }
  function target(e: HTMLElement): Target {
    const sig = signature(e);
    let ref = state.ids.get(e);
    if (!ref || state.refs.get(ref)?.signature !== sig) {
      ref = Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join("-");
      state.ids.set(e, ref);
      state.refs.set(ref, { element: e, signature: sig });
    }
    if (state.refs.size > 600) state.refs.delete(state.refs.keys().next().value!);
    const a = link(e);
    const exact = a && (!input.until || (!needsReview(e) && !a.hasAttribute("download"))) && /^https?:$/.test(a.protocol) && a.href === a.origin + a.pathname && a.href.length <= 300;
    return { ref, kind: kind(e), label: label(e), ...(exact ? { link: mask(a.href) } : {}) };
  }
  function outline(e: HTMLElement, ms = 1800) {
    state.outline?.remove();
    const r = e.getBoundingClientRect();
    const box = document.createElement("div");
    box.style.cssText = "position:fixed!important;pointer-events:none!important;z-index:2147483647!important;border:2px solid #e6a200!important;border-radius:6px!important;background:#ffcd381c!important;box-sizing:border-box!important";
    Object.assign(box.style, { left: (r.left - 2) + "px", top: (r.top - 2) + "px", width: (r.width + 4) + "px", height: (r.height + 4) + "px" });
    document.documentElement.append(box);
    state.outline = box;
    if (ms) setTimeout(() => box.remove(), ms);
  }
  function activity() {
    state.notice?.remove();
    // Clear of the ones other threads have here, so that each Stop can be clicked.
    const taken = [...states.values()].map((s) => s.notice?.isConnected && s.notice.style.bottom);
    let bottom = 18;
    while (taken.includes(bottom + "px")) bottom += 48;
    const box = document.createElement("div");
    box.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important;bottom:" + bottom + "px!important;left:50%!important;transform:translateX(-50%)!important";
    const root = box.attachShadow({ mode: "closed" });
    const pill = document.createElement("div");
    pill.style.cssText = "background:#202124;color:white;font:500 13px system-ui;display:flex;align-items:center;gap:11px;padding:0 6px 0 14px;border-radius:24px;box-shadow:0 3px 14px #1112;white-space:nowrap";
    const dot = document.createElement("span");
    dot.style.cssText = "width:8px;height:8px;border-radius:50%;background:#ffd23f";
    const stop = document.createElement("button");
    stop.textContent = "Stop";
    stop.style.cssText = "cursor:pointer;color:inherit;background:none;border:0;font:600 13px system-ui;padding:11px";
    stop.onclick = (event) => {
      if (event.isTrusted) void chrome.runtime.sendMessage({ stop: scope }).catch(() => {});
      box.remove();
    };
    pill.append(dot, "Agentbook", stop);
    root.append(pill);
    document.documentElement.append(box);
    state.notice = box;
    setTimeout(() => box.remove(), input.until ? Math.max(0, input.until - Date.now()) : 4000);
  }

  if (op === "pick") {
    state.picking?.();
    state.notice?.remove();
    return new Promise<PageResult>((resolve) => {
      const controller = new AbortController();
      const listen = { capture: true, signal: controller.signal };
      const end = (target?: Target) => {
        clearTimeout(timer);
        controller.abort();
        delete state.picking;
        state.outline?.remove();
        resolve(target ? { target } : {});
      };
      const timer = setTimeout(() => end(), 30_000);
      state.picking = () => end();
      const candidate = (event: Event) => {
        if (!(event.target instanceof Element)) return;
        const e = event.target.closest(controls) || event.target.closest("*:not(svg):not(path)");
        if (e instanceof HTMLElement && !privateField(e) && visible(e)) return e;
      };
      window.addEventListener("pointermove", (event) => {
        const e = candidate(event);
        if (e) outline(e, 0);
        else state.outline?.remove();
      }, listen);
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        window.addEventListener(type, (event) => {
          if (!event.isTrusted) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          if (type !== "click") return;
          const e = candidate(event);
          if (e && location.href === url) end(target(e));
          else end();
        }, listen);
      }
      window.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          end();
        }
      }, listen);
    });
  }
  if (!command) return changed;
  if (command.action === "read") {
    const text = rendered(document.body, 500_000);
    const start = command.offset;
    const end = start + 12000;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(controls))
      .filter((e) => e instanceof HTMLElement && !privateField(e) && visible(e) && !e.matches(":disabled,[aria-disabled=true]"))
      .sort((a, b) => Math.abs(a.getBoundingClientRect().top) - Math.abs(b.getBoundingClientRect().top));
    activity();
    const list: Target[] = [];
    let size = 0;
    for (const e of nodes.slice(0, 80)) {
      const item = target(e);
      size += JSON.stringify(item).length;
      if (size > 24000) break;
      list.push(item);
    }
    return { text: text.slice(start, end), ...(end < text.length ? { next: end } : {}), controls: list };
  }
  if (command.action === "scroll") {
    window.scrollBy({ top: (command.direction === "down" ? 1 : -1) * innerHeight * .8, behavior: "instant" });
    activity();
    return { done: true };
  }
  if (!("ref" in command)) return changed;
  const entry = state.refs.get(command.ref);
  const e = entry?.element;
  if (!entry || !e || !visible(e) || privateField(e) || signature(e) !== entry.signature || e.matches(":disabled,[aria-disabled=true]")) return changed;
  if (command.action === "highlight") {
    e.scrollIntoView({ block: "center", behavior: "instant" });
    outline(e);
    activity();
    return { done: true };
  }
  const isText = (field(e) && !(e instanceof HTMLInputElement && /^(button|submit|radio|checkbox)$/.test(e.type)) && !e.readOnly) ||
    (e.isContentEditable && e.matches('[contenteditable="true"]') && !e.querySelector('input,textarea,select'));
  if (command.action === "fill" && !isText) return { error: "Choose an editable text field." };
  const a = link(e);
  if (command.action === "click" && (!e.matches(controls) || (a && (!/^https?:$/.test(a.protocol) || a.username || a.password || a.hasAttribute("download"))))) return { error: "Choose a button or web link." };
  const value = field(e) ? e.value : e.isContentEditable ? e.textContent || "" : "";
  if (input.until) {
    // Recheck the live control both before and after the claim. A run can
    // operate navigation and disclosure controls, but can't submit a form,
    // choose a payment, or replace an existing draft on the person's behalf.
    const nav = /^(next|previous|back|forward|more|show more|load more|expand|collapse|filter|filters|sort|search|find|preview|details)( (page|results?|details?))?$/i;
    const button = e.matches('button,[role="button"],[role="tab"]');
    const simple = !e.closest("form") && !e.matches("[form],[formaction],[popovertargetaction=hide]") && button &&
      (nav.test(label(e)) || e.matches('[role="tab"],[aria-expanded]'));
    const linkOk = a && a.origin === location.origin && a.href === a.origin + a.pathname &&
      (!a.target || a.target === "_self") && !a.hasAttribute("ping") && !a.hasAttribute("download") && !document.querySelector("base[target]");
    const empty = !value && (e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && ["text", "search"].includes(e.type)));
    if (needsReview(e) ||
        (command.action === "click" ? !(a ? linkOk : simple) : !empty)) {
      return { error: "Control requires approval. Use Auto or Manual." };
    }
  }
  if (op === "preview" && ticket) {
    state.approved = { ticket, element: e, value };
    setTimeout(() => {
      if (state.approved?.ticket === ticket) delete state.approved;
    }, 38_000);
    outline(e, 5000);
    // A query-bearing link doesn't go to the agent. Still show the person
    // the destination in the approval, without the query or fragment.
    const destination = a && command.action === "click" ? mask((a.origin + a.pathname).slice(0, 300)) + (a.search || a.hash ? "…" : "") : undefined;
    return { target: { ...target(e), ...(destination && { link: destination }), replaces: !!value } };
  }
  const first = state.approved;
  delete state.approved;
  if (!first || !ticket || first.ticket !== ticket || first.element !== e || first.value !== value) return changed;
  if (command.action === "click") e.click();
  else if (command.action === "fill") {
    if (field(e)) {
      const proto = e instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(e, command.text);
    } else e.textContent = command.text;
    e.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: command.text }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
  }
  activity();
  return { done: true };
}
