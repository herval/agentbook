import { maxEdge, maxScreenshot } from "../plugin/shared/browser.ts";
import type { Screenshot } from "../plugin/shared/browser.ts";
import { targetOf } from "./tabs.ts";
import type { Tabs, Snapshot } from "./tabs.ts";

// Runs in the isolated top document. No field values or pixels leave Chrome
// during preview. Measure twice to cover layout changes during capture.
function masks() {
  const v = window.visualViewport;
  const x = v?.offsetLeft || 0, y = v?.offsetTop || 0;
  const width = innerWidth, height = innerHeight;
  const rects: number[][] = [];
  const visit = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll("*")) {
      if (e.shadowRoot) visit(e.shadowRoot);
      if (!e.matches('iframe,frame,fencedframe,embed,object,input,select,textarea,[contenteditable],[role="textbox"],[data-private],[data-sensitive]')) continue;
      for (const r of e.getClientRects()) {
        if (r.width && r.height && r.bottom > y && r.right > x && r.top < y + height && r.left < x + width) {
          rects.push([(r.left - x - 4) / width, (r.top - y - 4) / height, (r.width + 8) / width, (r.height + 8) / height]);
        }
        if (rects.length > 2000) throw new Error("Too many fields to mask.");
      }
    }
  };
  visit(document);
  return { width, height, x, y, scrollX, scrollY, rects, ratio: devicePixelRatio, zoom: v?.scale || 1 };
}

export async function measure(s: Snapshot) {
  const [frame] = await chrome.scripting.executeScript({ target: targetOf(s), world: "ISOLATED", func: masks });
  if (!frame?.result || frame.documentId !== s.document || frame.frameId !== 0) throw new Error("Page changed. Preview again.");
  return frame.result;
}

type Measured = ReturnType<typeof masks>;
export function still(before: Measured, after: Measured) {
  const at = ({ width, height, x, y, scrollX, scrollY, rects }: Measured) => JSON.stringify([width, height, x, y, scrollX, scrollY, rects]);
  if (at(before) !== at(after)) throw new Error("Page moved. Preview again.");
}
export function cover(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, rects: number[][], width: number, height: number) {
  ctx.fillStyle = "#25272b";
  for (const [x, y, w, h] of rects) ctx.fillRect(Math.floor(x * width), Math.floor(y * height), Math.ceil(w * width) + 2, Math.ceil(h * height) + 2);
}

// captureVisibleTab takes a window, not a tab. Check the active tab on both
// sides and discard even a round trip through another tab during the capture.
export async function capture(tabs: Tabs, s: Snapshot): Promise<Screenshot> {
  if (s.frame) throw new Error("Screenshots show the top page only.");
  let switched = false;
  const activated = (info: chrome.tabs.OnActivatedInfo) => {
    if (info.windowId === tabs.windowId && info.tabId !== s.tab) switched = true;
  };
  const check = async () => {
    await tabs.assert(s);
    const t = await chrome.tabs.get(s.tab);
    if (switched || !t.active || t.url !== s.url || !tabs.usable(t)) throw new Error("Tab switched. Preview again.");
  };
  chrome.tabs.onActivated.addListener(activated);
  try {
    const before = await measure(s);
    await check();
    const data = await chrome.tabs.captureVisibleTab(tabs.windowId, { format: "png" });
    await check();
    const after = await measure(s);
    still(before, after);
    const image = new Image();
    image.src = data;
    await image.decode();
    // Chrome can return a cropped surface under device emulation. Never
    // stretch masks to fit an image that doesn't match the measured page.
    if (before.zoom !== 1 || after.zoom !== 1 || before.ratio !== after.ratio ||
        Math.abs(image.width - before.width * before.ratio) > 2 || Math.abs(image.height - before.height * before.ratio) > 2) {
      throw new Error("Screenshot size differs from the page. Reset zoom or device emulation.");
    }
    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    const width = canvas.width = Math.max(1, Math.round(image.width * scale));
    const height = canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, width, height);
    cover(ctx, before.rects, width, height);
    await check();
    for (const quality of [.88, .74, .58, .42]) {
      const jpeg = canvas.toDataURL("image/jpeg", quality);
      if (jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length < maxScreenshot - 256) {
        return { tab: s.tab, width, height, data: jpeg.slice(jpeg.indexOf(",") + 1) };
      }
    }
    throw new Error("Screenshot too large. Reduce the window size.");
  } finally {
    chrome.tabs.onActivated.removeListener(activated);
  }
}
