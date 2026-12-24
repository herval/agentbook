import { useEffect, useState } from "react";
import type { Screenshot } from "../plugin/shared/browser.ts";
import type { Tabs, Snapshot } from "./tabs.ts";
import { siteAccess } from "./tabs.ts";
import { useShown } from "./use-tabs.ts";
import { capture } from "./vision.ts";

interface Props {
  tabs: Tabs;
  source: Snapshot;
  attach?: boolean;
  finish: (image?: Screenshot) => void;
}

// What lets Chrome show the extension a page's picture: the shortcut, pressed on that page.
async function shortcut(where = "") {
  const key = (await chrome.commands.getAll()).find(c => c.name === "preview-screenshot")?.shortcut;
  return key ? `Press ${key}${where} to preview.` : "Assign Preview a screenshot in chrome://extensions/shortcuts.";
}

// Display the exact, already-masked JPEG that would reach the agent. A
// keyboard invocation grants temporary capture access to the active tab.
export function ScreenshotReview({ tabs, source, attach, finish }: Props) {
  const [image, setImage] = useState<Screenshot>();
  const [error, setError] = useState("");
  // Which tab has to be in front, and what to do there. The panel stays with its own tab, so for another tab the person
  // reads this first, and comes back to the picture.
  const [behind, setBehind] = useState("");
  const other = source.tab !== tabs.home;
  const shown = useShown();
  const [zoom, setZoom] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const preview = async () => {
      setBehind("");
      setError("");
      setZoom(false);
      setImage(undefined);
      if (attach && tabs.attachment?.tab === source) {
        setImage(tabs.attachment.image);
        return;
      }
      try {
        if (!(await chrome.tabs.get(source.tab)).active) {
          const how = await shortcut(` on “${source.title}”`);
          if (live) setBehind(how);
          return;
        }
        const shot = await capture(tabs, source);
        if (live) setImage(shot);
      } catch (e) {
        if (!live) return;
        const locked = /activeTab|all_urls|permission/i.test(e.message);
        setError(locked ? await shortcut(other ? ` on “${source.title}”` : "") : e.message);
        // Still there for the shortcut.
        if (locked) return;
      }
      if (other && live) await chrome.tabs.update(tabs.home, { active: true }).catch(() => {});
    };
    const trigger = (message: { preview?: number }, sender: chrome.runtime.MessageSender) => {
      if (sender.id === chrome.runtime.id && !sender.tab && message.preview === source.tab) setAttempt(n => n + 1);
    };
    chrome.runtime.onMessage.addListener(trigger);
    void preview();
    return () => { live = false; chrome.runtime.onMessage.removeListener(trigger); };
  }, [tabs, source, attempt]);
  // Back on the panel's own tab, which is the one to capture.
  useEffect(() => { if (shown && behind && !other) setAttempt(n => n + 1); }, [shown, behind]);

  const confirm = async () => {
    try {
      await tabs.assert(source);
      if (!await siteAccess(source.url)) throw new Error("Site access removed.");
      finish(image);
    } catch (e) {
      setError(e.message);
      setImage(undefined);
    }
  };
  return <section className="decision shot" aria-live="polite">
    <div className="row"><strong>Screenshot</strong><bdi>{new URL(source.url).origin}</bdi></div>
    {image && <button className={"preview" + (zoom ? " zoom" : "")} aria-label={zoom ? "Reduce screenshot" : "Enlarge screenshot"}
      onClick={() => setZoom(!zoom)} onKeyDown={e => { if (e.key === "Escape") setZoom(false); }}>
      <img alt="Screenshot preview" src={"data:image/jpeg;base64," + image.data} />
    </button>}
    {error && <div role="alert">{error}</div>}
    {behind && other && <div>{behind}</div>}
    {!error && !behind && !image && <div role="status">Capturing…</div>}
    <div className="buttons">
      <button className="outline" onClick={() => finish()}>{attach ? "Discard" : "Decline"}</button>
      {behind ? <button className="primary" onClick={() => void tabs.focus(source.tab).then(() => setAttempt(n => n + 1), e => setError(e.message))}>Show tab</button>
        : image ? <button className="primary" onClick={confirm}>{attach ? "Attach" : "Share once"}</button>
        : error && <button className="primary" onClick={() => setAttempt(n => n + 1)}>Retry</button>}
    </div>
  </section>;
}
