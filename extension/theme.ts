import { createContext, useLayoutEffect } from "react";
import { isTheme, type ThemeId } from "../plugin/shared/themes.ts";
import { findEdition } from "../web/themes/catalog.ts";
import { hostAccess } from "./account.ts";
import type { Book } from "./connection.ts";

// Only a paired hub chooses the edition. Older hubs and the connection screen use Slip.
export const Edition = createContext<ThemeId>("slip");
export const icon = (id: ThemeId) => `themes/icons/${id}.png`;

export function useEdition(theme: unknown) {
  const id = isTheme(theme) ? theme : "slip";
  useLayoutEffect(() => {
    const root = document.documentElement;
    const form = findEdition(id)?.font.form;
    root.dataset.edition = id;
    if (form) root.dataset.form = form;
    else delete root.dataset.form;
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (link) link.href = icon(id);
  }, [id]);
  return id;
}

type Mode = "light" | "dark" | "system";
function applyMode(mode: Mode) {
  if (mode === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
}

// The mode a panel last saw an Agentbook page in.
interface Appearance { id: string; mode: Mode }
export async function keepMode({ id }: Book) {
  const { appearance } = await chrome.storage.local.get<{ appearance?: Appearance }>("appearance");
  if (appearance?.id === id) applyMode(appearance.mode);
}

// Color mode belongs to the browser. Observe only already open Agentbook pages.
// A change of edition is a hint to recheck the paired account, which can differ
// from the person signed in on the web.
export function watchAppearance(book: Book, refresh: () => void) {
  let closed = false;
  let mode: Mode | undefined;
  const ports = new Map<string, chrome.runtime.Port>();
  const setMode = (value: unknown, remember: boolean) => {
    if (closed || mode === value || (value !== "light" && value !== "dark" && value !== "system")) return;
    mode = value;
    applyMode(mode);
    if (remember) void chrome.storage.local.set({ appearance: { id: book.id, mode } });
  };
  void chrome.storage.local.get<{ appearance?: Appearance }>("appearance").then(({ appearance }) => {
    if (!mode && appearance?.id === book.id) setMode(appearance.mode, false);
  });

  async function attach(tab: chrome.tabs.Tab) {
    if (!tab.id || !tab.url?.startsWith(book.origin + "/") || tab.incognito || tab.discarded ||
        new URL(tab.url).pathname !== "/" || tab.status !== "complete") return;
    try {
      const [doc] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bridge.js"], world: "ISOLATED" });
      if (closed || !doc?.documentId || ports.has(doc.documentId)) return;
      const port = chrome.tabs.connect(tab.id, { documentId: doc.documentId, name: "appearance:" + book.origin });
      ports.set(doc.documentId, port);
      port.onDisconnect.addListener(() => { void chrome.runtime.lastError; ports.delete(doc.documentId); });
      port.onMessage.addListener(message => {
        if (closed) return;
        setMode(message.mode, true);
        if (message.changed) refresh();
      });
    } catch { /* A closed tab or withheld site access leaves the last mode in place. */ }
  }
  const updated = (_: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
    if (change.status === "complete") void attach(tab);
  };
  chrome.tabs.onUpdated.addListener(updated);
  void chrome.tabs.query({ url: hostAccess(book.origin).origins }).then(tabs => {
    if (!closed) tabs.forEach(attach);
  });
  return () => {
    closed = true;
    chrome.tabs.onUpdated.removeListener(updated);
    for (const port of ports.values()) port.disconnect();
    applyMode("system");
  };
}
