// What the person said Always allow to: one kind of action (as its card names it) on one site, in every thread of this
// Chrome's connection, until they take it back in the Browser menu or disconnect (forget, in account.ts). Only actions.ts
// says which cards offer it.
import { useEffect, useState } from "react";
import { saved } from "./account.ts";

export type Always = Record<string, string[]>;
const KEY = "always";

export async function alwaysOf(profile: string): Promise<Always> {
  const { [KEY]: kept } = await chrome.storage.local.get<{ always?: { profile: string; sites: Always } }>(KEY);
  return kept?.profile === profile ? kept.sites : {};
}
export const isAlways = async (profile: string, site: string, verb: string) => !!(await alwaysOf(profile))[site]?.includes(verb);

// Under the connection's own lock: two panels can say one at once, and one that's disconnected meanwhile keeps nothing.
const change = (profile: string, edit: (sites: Always) => void) => navigator.locks.request("agentbook-profile", async () => {
  if ((await saved())?.id !== profile) return;
  const sites = await alwaysOf(profile);
  edit(sites);
  await chrome.storage.local.set({ [KEY]: { profile, sites } });
});
export const allowAlways = (profile: string, site: string, verb: string) =>
  change(profile, (sites) => { sites[site] = [...new Set([...sites[site] || [], verb])]; });
export const askAgain = (profile: string, site: string) => change(profile, (sites) => { delete sites[site]; });

export function useAlways(profile: string) {
  const [sites, setSites] = useState<Always>({});
  useEffect(() => {
    let gone = false;
    const read = () => void alwaysOf(profile).then((all) => { if (!gone) setSites(all); });
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[KEY]) read();
    };
    chrome.storage.onChanged.addListener(changed);
    read();
    return () => {
      gone = true;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [profile]);
  return sites;
}
