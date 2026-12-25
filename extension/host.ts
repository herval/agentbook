// Puts the card on a web page (needs.ts), over whatever else the page shows. This runs in the page, in the extension's
// own world, and goes there as it's written here: it can name nothing outside itself. The page gets an empty element. The
// frame is in a closed shadow tree and its address is a new one each time Chrome starts, so the page can't tell what's
// there, and nothing on the page can read the card or press what's on it.
export interface CardSays {
  // What the card needs of the page: its size, a place over what has covered it, or to be gone.
  card: "size" | "top" | "close";
  width?: number;
  height?: number;
  // Put away, at the edge of the window, where a page has least that's its own.
  folded?: boolean;
}

// Whether the page shows the card. One that's there already stays as it is.
export function placeCard(url: string): Promise<boolean> {
  const here = globalThis as typeof globalThis & { agentbookCard?: { host: HTMLElement; shown: Promise<boolean> } };
  if (here.agentbookCard?.host.isConnected) return here.agentbookCard.shown;
  const host = document.createElement("div");
  // Before Chrome 128, which says how far a page is zoomed, a page could shrink and move the card: none there.
  if (!("currentCSSZoom" in host)) return Promise.resolve(false);
  const frame = document.createElement("iframe");
  frame.title = "Agentbook";
  frame.src = url;
  // A page that takes only frames that opt in to being embedded (COEP) takes this one.
  (frame as HTMLIFrameElement & { credentialless: boolean }).credentialless = true;
  // Said here with !important, nothing in the page's own styles can change it. The element is only a point in the corner
  // of the window: where the card goes from there is said on the frame, which the page can't reach. Out of Chrome's top
  // layer, where what's around the element could move it, it doesn't show.
  const look = new CSSStyleSheet();
  look.replaceSync(`
    :host { all: initial !important; display: block !important; position: fixed !important; inset: 0 0 auto auto !important; width: 0 !important; height: 0 !important; }
    :host(:not(:popover-open)) { display: none !important; }
    iframe { position: absolute; top: 16px; right: 16px; box-sizing: border-box; width: 360px; max-width: calc(100vw - 32px); height: 1px; max-height: calc(100vh - 32px); border: 0; border-radius: 16px; box-shadow: 0 0 0 1px #0000001f, 0 2px 6px #00000014, 0 12px 40px #00000038; visibility: hidden; }
    .folded { top: 40vh; right: 0; border-radius: 16px 0 0 16px; }
    @media print { :host { display: none !important; } }
  `);
  const root = host.attachShadow({ mode: "closed" });
  root.adoptedStyleSheets = [look];
  root.append(frame);

  // A page can zoom all that's on it. The card keeps its size and its place, so nobody presses what they can't read, or
  // what was somewhere else a moment ago.
  const zoomed = new ResizeObserver(() => { frame.style.zoom = String(1 / host.currentCSSZoom); });
  zoomed.observe(frame, { box: "device-pixel-content-box" });

  // Over everything, which is where Chrome has popovers, but for a video that fills the screen; in the page's own dialog
  // while one keeps the rest from being pressed. Moved as it is where Chrome can: put in anew, the frame loads again.
  function onTop() {
    if (document.fullscreenElement) return;
    const to = [...document.querySelectorAll("dialog:modal")].at(-1) || document.documentElement;
    if (host.matches(":popover-open")) host.hidePopover();
    host.popover = "manual";
    if (host.parentNode !== to) {
      if (host.isConnected && "moveBefore" in to) (to as Element & { moveBefore(n: Node, before: null): void }).moveBefore(host, null);
      else to.append(host);
    }
    host.showPopover();
  }

  let again = 3;
  const shown = new Promise<boolean>((done) => {
    const late = setTimeout(close, 8000);
    function hear(m: CardSays, sender: chrome.runtime.MessageSender) {
      if (sender.id !== chrome.runtime.id || !m?.card) return;
      if (m.card === "close") return close();
      if (m.card === "top") return void (again-- > 0 && onTop());
      clearTimeout(late);
      frame.style.width = m.width + "px";
      frame.style.height = m.height + "px";
      frame.className = m.folded ? "folded" : "";
      frame.style.visibility = "visible";
      done(true);
    }
    function close() {
      clearTimeout(late);
      chrome.runtime.onMessage.removeListener(hear);
      zoomed.disconnect();
      host.remove();
      if (here.agentbookCard?.host === host) delete here.agentbookCard;
      done(false);
    }
    chrome.runtime.onMessage.addListener(hear);
  });
  here.agentbookCard = { host, shown };
  onTop();
  return shown;
}
