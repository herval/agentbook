// Mermaid, built on its own beside the page's code (server/web-assets.ts: mermaid/mermaid.js and its pieces): it's
// twice the size of the rest of the page, and only a Mermaid diagram needs it, so the page loads it once one shows
// (components/visual/Mermaid.tsx), and then only the pieces that kind of diagram needs.
export { default } from "mermaid";
