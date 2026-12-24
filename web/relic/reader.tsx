// Pass the picked package's files, saved rows and assets to the reader. Never provide Agent Book
// state, connector callbacks or the executable frame bridge.
import { createRoot } from "react-dom/client";
import { decodeFiles, RelicView } from "@open-relics/react";
import { Formula } from "./Formula.tsx";
import "./reader.css";

export type ReaderState = "ready" | "unavailable" | "invalid";
export function mount(el: HTMLElement, input: Record<string, string>, setState: (state: ReaderState) => void) {
  const { files, assetUrl } = decodeFiles(input);
  const shadow = el.shadowRoot ?? el.attachShadow({ mode: "open" });
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/relic/relic.css";
  const view = document.createElement("div");
  const root = createRoot(view, { onUncaughtError: () => setState("invalid") });
  link.onload = () => {
    root.render(
      <RelicView
        files={files}
        host={{
          assetUrl,
          // Leave diagram source to the reader's static fallback.
          renderBlock: (kind, source) => kind === "mermaid" ? undefined : <Formula source={source} inline={kind === "inlineMath"} />,
        }}
      />,
    );
    setState("ready");
  };
  link.onerror = () => setState("unavailable");
  shadow.replaceChildren(link, view);
  return () => {
    link.onload = link.onerror = null;
    root.unmount();
    shadow.replaceChildren();
  };
}
