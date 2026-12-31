// This function is serialized by chrome.scripting and runs in the isolated
// world of the selected document. Keep every dependency inside the function.
import type { BrowserAction, Where } from "../plugin/shared/browser.ts";

export type Target = { ref: string; kind: string; label: string; link?: string; replaces?: boolean; grave?: boolean };
// Which buttons ask each time, by what they say: a line for each language (English, Portuguese and Spanish, French,
// German), without accents. A list never has every label, so it's the floor, which a page that fools the agent can't
// talk away. For what says something else, the agent is told to ask (eachTime in plugin/shared/browser.ts).
const each = {
  send: [
    "send|submit|reply|post|tweet|publish|deploy|share|invite",
    "enviar|envia|responder|publicar|postar|compartilhar|compartir|convidar",
    "envoyer|publier|partager",
    "senden|absenden|veroffentlichen|teilen",
  ],
  delete: [
    "delete|remove|erase|discard|destroy",
    "excluir|apagar|deletar|remover|eliminar|borrar|descartar",
    "supprimer|effacer",
    "loschen|entfernen",
  ],
  pay: [
    "buy|pay|purchase|payment|checkout|check out|(place|confirm|complete) (your |my )?order|donate|transfer|withdraw|subscribe|unsubscribe",
    "comprar|pagar|pague|pagamento|pago|finalizar|transferir|assinar|doar",
    "acheter|payer|abonner",
    "kaufen|bezahlen|zahlungspflichtig|bestellen|abonnieren",
  ],
  agree: [
    "confirm|authori[sz]e|approve|merge|accept",
    "confirmar|autorizar|aprovar|aprobar|aceitar|aceito|aceptar|acepto",
    "valider|confirmer|accepter",
    "bestatigen|akzeptieren|annehmen",
  ],
  // To someone, as the person. "Like" is a word of any headline's too, so it counts only at either end of a line.
  react: [
    "comment|(un)?follow(?! up)",
    "comentar|comentario|seguir|curtir|descurtir|me gusta",
    "commenter|commentaire|suivre|j.aime",
    "kommentieren|kommentar|folgen|entfolgen|gefallt mir",
  ],
  join: [
    "add (.{0,60} )?friend|join|connect",
    "(adicionar|agregar|anadir) (.{0,60} )?amig[oa]s?|participar|unirse|unirme|unete|conectar",
    "ajouter (.{0,60} )?amie?s?|rejoindre|connecter",
    "freund(/?in)? (.{0,60} )?hinzufugen|beitreten|vernetzen",
  ],
};
export const graveWords = String.raw`\b(${Object.values(each).flat().join("|")})\b|^\W*(react )?(un)?like\b|\b(un)?like\W*$`;
// What a step (steps.ts) is about to do with a control, for real input to follow.
// click: where to press. text: the same, in a field. key: what has the focus. option: a dropdown's, set at once.
// over: where to point or drop. view: scrolled to. there: only whether it's on the page.
export interface Aim {
  need: "click" | "text" | "key" | "option" | "over" | "view" | "there";
  where?: Where;
  option?: string;
  key?: string;
  // Sees to it that the press lands on this control as it is now, or on nothing.
  arm?: boolean;
  // The person allowed this very press.
  allowed?: boolean;
}
export type PageOp = {
  op: "pick" | "cancel" | "preview" | "run" | "clear" | "aim" | "drawn" | "landed" | "caret" | "search";
  url: string;
  scope: string;
  command?: BrowserAction;
  ticket?: string;
  embedded?: boolean;
  until?: number;
  words?: string;
  aim?: Aim;
  // Where the mouse is about to go, in this page's window; none once Chrome has drawn the page as it is now.
  at?: { x: number; y: number };
  caret?: "all" | "end";
  text?: string;
};
export interface PageResult {
  error?: string;
  target?: Target;
  text?: string;
  next?: number;
  controls?: Target[];
  done?: boolean;
  // Of an aim: what it waits for, or where the control is, in its frame's window.
  wait?: string;
  x?: number;
  y?: number;
  checked?: boolean;
  // Whether what has the focus takes text.
  inField?: boolean;
  // A press that the page moved something else under, and that was stopped.
  missed?: boolean;
  lines?: string[];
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
    guard?: { missed: boolean; end: () => void };
    // Where embedded pages were before we scrolled, until Chrome has drawn it.
    left?: DOMRect[];
  };
  // One for each panel at work here: a thread reading the page leaves another's refs and selection alone.
  const isolated = globalThis as typeof globalThis & { bookStates?: Map<string, State> };
  const states = isolated.bookStates ??= new Map<string, State>();
  const last = states.get(scope);
  function clear(s: State) {
    s.picking?.();
    s.notice?.remove();
    s.outline?.remove();
    s.guard?.end();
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
  // Whether to ask each time, as far as the words on a control and its form say.
  const words = new RegExp(input.words || "(?!)", "im");
  function grave(e: HTMLElement) {
    const a = link(e);
    let path = a?.pathname || "";
    try { path = decodeURIComponent(path); } catch { return true; }
    const says = [label(e), e.id, e.getAttribute("name"), e.getAttribute("title"), e.getAttribute("value"), path].join("\n").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").normalize("NFD").replace(/\p{M}/gu, "");
    if (words.test(says)) return true;
    // "Continue" on a form with a card, or a password.
    const form = (e as HTMLButtonElement).form;
    const submits = !!form && (e instanceof HTMLButtonElement ? e.type === "submit" : e instanceof HTMLInputElement && ["submit", "image"].includes(e.type));
    return submits && [...form.elements].some((f) => f instanceof HTMLInputElement && (f.type === "password" || sensitive.test([f.id, f.name, f.autocomplete].join(" "))));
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
  function isText(e: HTMLElement) {
    return (field(e) && !(e instanceof HTMLInputElement && /^(button|submit|radio|checkbox)$/.test(e.type)) && !e.readOnly) ||
      (e.isContentEditable && e.matches('[contenteditable="true"]') && !e.querySelector('input,textarea,select'));
  }
  const badLink = (a: HTMLAnchorElement | null) => !!a && (!/^https?:$/.test(a.protocol) || !!a.username || !!a.password || a.hasAttribute("download"));
  // Chrome takes the mouse to what the last picture it drew has at the spot. Right after a scroll that can be an embedded
  // page which was there until then, and a press would be one in that page, which nobody asked for.
  const leaving = () => {
    const now = [...document.querySelectorAll("iframe,frame,object,embed")].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height && r.bottom > 0 && r.top < innerHeight);
    if (now.length) state.left = [...state.left || [], ...now].slice(-100);
  };
  if (op === "drawn") {
    const { at } = input;
    if (!at) delete state.left;
    return at && state.left?.some((r) => at.x >= r.left - 1 && at.x <= r.right + 1 && at.y >= r.top - 1 && at.y <= r.bottom + 1) ? { wait: "the page isn't drawn yet" } : { done: true };
  }
  if (op === "landed") {
    const { missed } = state.guard || {};
    state.guard?.end();
    return missed ? { missed } : { done: true };
  }
  if (op === "search") {
    const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
    const want = plain(input.text || "");
    const lines = rendered(document.body, 500_000).split("\n");
    const found = Array.from(document.querySelectorAll<HTMLElement>(controls))
      .filter((e) => e instanceof HTMLElement && !privateField(e) && visible(e) && plain(label(e)).includes(want)).slice(0, 20).map(target);
    const has = lines.filter((line) => plain(line).includes(want)).slice(0, 20).map((line) => line.replace(/\s+/g, " ").slice(0, 300));
    // Words the page splits over several elements.
    return { done: !!found.length || !!has.length || plain(lines.join(" ")).includes(want), controls: found, lines: has };
  }
  if (op === "caret") {
    const e = document.activeElement;
    if (!(e instanceof HTMLElement) || !isText(e) || privateField(e)) return { error: "The field lost the focus. Read the tab again." };
    if (field(e) && input.caret === "all") e.select();
    else if (field(e)) try { e.setSelectionRange(e.value.length, e.value.length); } catch { /* An email field has no caret to set. */ }
    else {
      getSelection()!.selectAllChildren(e);
      if (input.caret === "end") getSelection()!.collapseToEnd();
    }
    return { done: true };
  }
  if (op === "aim") {
    const { need, where, option, key = "", arm, allowed } = input.aim!;
    state.guard?.end();
    const kinds: Record<string, string> = {
      button: 'button,input[type="submit"],input[type="button"],summary', link: "a[href]", combobox: "select", listbox: "select", checkbox: 'input[type="checkbox"]',
      radio: 'input[type="radio"]', searchbox: 'input[type="search"]', heading: "h1,h2,h3,h4,h5,h6", img: "img",
      textbox: '[contenteditable="true"],textarea,input:not([type]),input[type="text"],input[type="search"],input[type="email"],input[type="url"],input[type="tel"]',
    };
    // A box drawn by its label, with the real one hidden.
    const shown = (e: HTMLElement) => visible(e) ? e : e instanceof HTMLInputElement && /^(checkbox|radio)$/.test(e.type) && !e.closest(skip) ? [...e.labels || []].find(visible) : undefined;
    let e: HTMLElement;
    if (!where) {
      const has = document.activeElement;
      if (has?.matches("iframe,frame")) return { error: "The focus is in an embedded page. Name the frame." };
      e = has instanceof HTMLElement ? has : document.body;
    } else {
      let all: Element[];
      if ("ref" in where) {
        const known = state.refs.get(where.ref);
        if (!known?.element.isConnected || signature(known.element) !== known.signature) return { error: "Control changed. Read the tab again." };
        all = [known.element];
      } else if ("css" in where) {
        try { all = [...document.querySelectorAll(where.css)]; } catch { return { error: "Invalid CSS selector." }; }
      } else {
        const name = where.name.replace(/\s+/g, " ").toLowerCase();
        all = [...document.querySelectorAll(`[role="${where.role}"]` + (kinds[where.role] ? "," + kinds[where.role] : ""))]
          .filter((e) => (!e.hasAttribute("role") || e.getAttribute("role") === where.role) && label(e as HTMLElement).toLowerCase() === name);
      }
      const html = all.filter((e) => e instanceof HTMLElement);
      const seen = html.filter(shown);
      if (!html.length) return { wait: "no such control" };
      if (!seen.length) return { wait: "the control is hidden" };
      if (seen.length > 1) return { error: seen.length + " controls match. Use a ref from read or find." };
      e = seen[0];
    }
    if (need === "there") return { done: true };
    if (e.matches(":disabled,[aria-disabled=true]")) return { wait: "the control is disabled" };
    if ((need === "text" || need === "option") && privateField(e)) return { error: "Password, card and key fields are for the person to fill in." };
    if (need === "option") {
      if (!(e instanceof HTMLSelectElement)) return { error: "Not a dropdown. Click to open the list, then click the option." };
      const o = [...e.options].find((o) => o.value === option || o.label.trim() === option!.trim());
      if (!o || o.disabled) return { error: "No such option. There are: " + [...e.options].slice(0, 30).map((o) => short(o.label)).join(", ").slice(0, 250) };
      // Chrome draws an open list outside the page, where no input of ours goes.
      e.value = o.value;
      e.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
      activity();
      return { done: true };
    }
    if (need === "text" && !isText(e)) return { error: "Choose an editable text field." };
    // Holds until the press has been, for this page's own clicks and keys as for the person's.
    const guard = (events: string[], right: (event: Event) => boolean) => {
      const controller = new AbortController();
      // Our own Stop is never what gets pressed.
      const pills = [...states.values()].map((s) => s.notice).filter((n) => !!n);
      for (const n of pills) n.style.setProperty("pointer-events", "none", "important");
      const g = { missed: false, end: () => {
        clearTimeout(timer);
        controller.abort();
        for (const n of pills) n.style.removeProperty("pointer-events");
        if (state.guard === g) delete state.guard;
      } };
      const timer = setTimeout(() => g.end(), 8000);
      state.guard = g;
      for (const type of events) window.addEventListener(type, (event) => {
        if (!event.isTrusted) return;
        if (!g.missed && location.href === url && right(event)) return;
        g.missed = true;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, { capture: true, signal: controller.signal });
    };
    if (need === "key") {
      if (where && document.activeElement !== e) {
        e.focus();
        if (document.activeElement !== e) return { error: "The control doesn't take the focus." };
      }
      const pressed = key.split("+").pop()!;
      const editor = e instanceof HTMLTextAreaElement || e.isContentEditable || (e.matches('[role="textbox"]') && !(e instanceof HTMLInputElement));
      const inField = editor || (field(e) && isText(e)) || (e instanceof HTMLInputElement && e.type === "password");
      const chat = /message|comment|reply|chat|mensagem|mensaje|coment|respost|respuesta|nachricht|kommentar|antwort/i;
      const sends = () => {
        if (pressed === "Delete" || pressed === "Backspace") return !inField && e !== document.body;
        if (pressed === "Space") return !inField && grave(e);
        if (pressed !== "Enter") return false;
        // In an editor Enter alone sends in a chat, and with Shift it's a new line.
        if (editor) return key !== "Shift+Enter";
        if (!inField) return grave(e);
        const form = (e as HTMLInputElement).form;
        if (!form) return chat.test(label(e) + " " + e.id);
        const button = [...form.elements].find((b) => (b instanceof HTMLButtonElement || b instanceof HTMLInputElement) && /^(submit|image)$/.test(b.type)) as HTMLElement | undefined;
        return chat.test(label(e)) || (button ? grave(button) : [...form.elements].some((f) => f instanceof HTMLInputElement && f.type === "password"));
      };
      const isGrave = sends();
      if (!inField && (pressed === "Enter" || pressed === "Space") && badLink(link(e))) return { error: "Choose a button or web link." };
      activity();
      if (arm) guard(["keydown"], (event) => event.composedPath().includes(e) && (allowed || !sends()));
      return { inField, target: { ref: "", kind: kind(e), label: label(e), ...(isGrave && { grave: true }) } };
    }
    const on = shown(e)!;
    if (need === "view" || arm === undefined) {
      leaving();
      on.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    }
    if (need === "view") {
      activity();
      return { done: true };
    }
    const box = [...on.getClientRects()].find((r) => r.width > 1 && r.height > 1) || on.getBoundingClientRect();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const pills = [...states.values()].map((s) => s.notice).filter((n) => !!n);
    for (const n of pills) n.style.setProperty("pointer-events", "none", "important");
    let top = document.elementFromPoint(x, y);
    for (const n of pills) n.style.removeProperty("pointer-events");
    while (top && !on.contains(top) && (top.getRootNode() as ShadowRoot).host) top = (top.getRootNode() as ShadowRoot).host;
    const covers = (t: Element | null) => !t || !(on.contains(t) || (e as HTMLInputElement).labels && [...(e as HTMLInputElement).labels!].some((l) => l.contains(t)));
    if (covers(top)) return { wait: "something covers the control" };
    // A row or a card can have a button of its own right where it's pressed.
    const under = (t: Element | null) => {
      const c = t?.closest(controls);
      return c instanceof HTMLElement && on.contains(c) ? c : e;
    };
    const press = under(top);
    if (press instanceof HTMLInputElement && press.type === "file") return { error: "Files are for the person to add." };
    const a = link(press);
    if (need === "click" && badLink(a)) return { error: "Choose a button or web link." };
    const isGrave = need === "text" ? false : grave(press);
    if (arm) {
      const was = signature(press);
      activity();
      guard(["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"], (event) => {
        // A press that began well can end on what the page changed in answer.
        if (!/down$/.test(event.type)) return true;
        return !covers(event.target as Element) && under(event.target as Element) === press && signature(press) === was && (allowed || need === "text" || !grave(press));
      });
    }
    const destination = a && mask((a.origin + a.pathname).slice(0, 300)) + (a.search || a.hash ? "…" : "");
    const pressed = e.getAttribute("aria-checked");
    return {
      x, y, target: { ...target(press), ...(destination && { link: destination }), ...(isGrave && { grave: true }) },
      ...(e instanceof HTMLInputElement && /^(checkbox|radio)$/.test(e.type) ? { checked: e.checked } : pressed ? { checked: pressed === "true" } : {}),
    };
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
    leaving();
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
  if (command.action === "fill" && !isText(e)) return { error: "Choose an editable text field." };
  const a = link(e);
  if (command.action === "click" && (!e.matches(controls) || badLink(a))) return { error: "Choose a button or web link." };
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
    return { target: { ...target(e), ...(destination && { link: destination }), replaces: !!value, ...(command.action === "click" && grave(e) && { grave: true }) } };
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
