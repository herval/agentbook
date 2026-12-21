import { useEffect, useState } from "react";
import type { Screenshot } from "../plugin/shared/browser.ts";
import type { Tabs, Snapshot } from "./tabs.ts";
import { siteAccess } from "./tabs.ts";
import { capture } from "./vision.ts";

interface Props {
  tabs: Tabs;
  source: Snapshot;
  attach?: boolean;
  finish: (image?: Screenshot) => void;
}

// Display the exact, already-masked JPEG that would reach the agent. A
// keyboard invocation grants temporary capture access to the active tab.
export function ScreenshotReview({ tabs, source, attach, finish }: Props) {
  const [image, setImage] = useState<Screenshot>();
  const [error, setError] = useState("");
  const [inactive, setInactive] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const preview = async () => {
      setInactive(false);
      setError("");
      setZoom(false);
      setImage(undefined);
      if (attach && tabs.attachment?.tab === source) {
        setImage(tabs.attachment.image);
        return;
      }
      try {
        if (!(await chrome.tabs.get(source.tab)).active) {
          if (live) setInactive(true);
          return;
        }
        const shot = await capture(tabs, source);
        if (live) setImage(shot);
      } catch (e) {
        if (!live) return;
        if (/activeTab|all_urls|permission/i.test(e.message)) {
          const shortcut = (await chrome.commands.getAll()).find(c => c.name === "preview-screenshot")?.shortcut;
          setError(shortcut ? "Press " + shortcut + " to preview." : "Assign Preview a screenshot in chrome://extensions/shortcuts.");
        } else setError(e.message);
      }
    };
    const trigger = (message: { preview?: number }, sender: chrome.runtime.MessageSender) => {
      if (sender.id === chrome.runtime.id && !sender.tab && message.preview === source.tab) setAttempt(n => n + 1);
    };
    chrome.runtime.onMessage.addListener(trigger);
    void preview();
    return () => { live = false; chrome.runtime.onMessage.removeListener(trigger); };
  }, [tabs, source, attempt]);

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
    {!error && !inactive && !image && <div role="status">Capturing…</div>}
    <div className="buttons">
      <button className="outline" onClick={() => finish()}>{attach ? "Discard" : "Decline"}</button>
      {inactive ? <button className="primary" onClick={() => void tabs.focus(source.tab).then(() => setAttempt(n => n + 1), e => setError(e.message))}>Show tab</button>
        : image ? <button className="primary" onClick={confirm}>{attach ? "Attach" : "Share once"}</button>
        : error && <button className="primary" onClick={() => setAttempt(n => n + 1)}>Retry</button>}
    </div>
  </section>;
}
