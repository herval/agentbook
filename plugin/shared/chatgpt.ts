// What comes in from ChatGPT (design/chatgpt-imports.md), as a machine with Codex on it hands it over and the page shows
// it: the pages and sites to pick from (chatgpt.list), a page as docs (chatgpt.page) and a site that's only files
// as an app's (chatgpt.site). The machine reads them (plugin/cli/chatgpt.ts), as whoever is signed in to ChatGPT in
// its Codex; the server makes what's picked its person's (server/api/chatgpt.ts).

export interface GptItem {
  id: string;
  // Slides are listed, and come in as the PowerPoint file ChatGPT exports (pptx.ts): no tool that Codex has opens one.
  kind: "page" | "site" | "slides";
  title: string;
  emoji?: string;
  url: string | null;
  updated: string | null;
  // A page's: the Space it's in, by name.
  space?: string;
  // A site's: the folder on that machine its code is in, and whether what's built in it is all there is to it, so it
  // can be taken as it is (else an agent builds it). Neither: its code isn't there.
  folder?: string;
  ready?: boolean;
}
export interface GptList {
  // Codex isn't signed in with ChatGPT there, or what went wrong; and then no items.
  why?: string;
  items: GptItem[];
  // Kinds there are but nothing here takes yet: { Sheets: 2 }.
  others?: Record<string, number>;
}
// A page brought over, as a doc: the first is the one picked, the rest are the pages inside it. A link from one to
// another is to #/chatgpt/<its page's id> until each has an id here.
export interface GptDoc {
  id: string;
  parent: string | null;
  title: string;
  emoji?: string;
  url: string;
  text: string;
  // What the page told the agent that keeps it.
  guide?: string;
  files: Record<string, { sha: string }>;
  states?: Record<string, unknown>;
  comments: { quote: string; resolved: boolean; msgs: { name: string; at: string; text: string }[] }[];
}
export interface GptPage {
  docs: GptDoc[];
  // What didn't come, a sentence each.
  notes: string[];
}
export interface GptSite {
  title: string;
  about: string;
  url: string | null;
  files: Record<string, { sha: string }>;
  notes: string[];
}
export const GPT_LINK = "#/chatgpt/";
// The most pages one import brings: the one picked and those inside it.
export const GPT_PAGES_MAX = 60;

// The page (or the slides) a link names (https://chatgpt.com/space/page_…), or null.
export const gptPageOf = (s: unknown): string | null => /^(?:https:\/\/chatgpt\.com)?\/space\/(page_[0-9a-f]{16,64})\/?(?:[?#].*)?$/i.exec(String(s || "").trim())?.[1] || null;
// Where something was copied from, when it's ChatGPT's: a page's link, or a site's (https://<name>.chatgpt.site).
export function gptLink(v: unknown): string | null {
  const s = String(v || "").trim().split(/[?#]/)[0].replace(/\/$/, "");
  if (gptPageOf(s)) return s;
  return /^https:\/\/(?:[a-z0-9-]+\.){1,3}chatgpt\.site$/i.test(s) ? s : null;
}
