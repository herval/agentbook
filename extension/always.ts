// The sites where the person said Always allow: clicks, fills and replaced text there don't ask, in every thread of this
// Chrome's connection, until they take a site back in the Browser menu or disconnect (forget, in account.ts). Only
// actions.ts says which cards offer it.
import { useEffect, useState } from "react";
import { saved } from "./account.ts";

const KEY = "always";

export async function alwaysOn(profile: string): Promise<string[]> {
  const { [KEY]: kept } = await chrome.storage.local.get<{ always?: { profile: string; sites: string[] } }>(KEY);
  return kept?.profile === profile ? kept.sites : [];
}

// Under the connection's own lock: two panels can say one at once, and one that's disconnected meanwhile keeps nothing.
const change = (profile: string, edit: (sites: string[]) => string[]) => navigator.locks.request("agentbook-profile", async () => {
  if ((await saved())?.id === profile) await chrome.storage.local.set({ [KEY]: { profile, sites: edit(await alwaysOn(profile)) } });
});
export const allowAlways = (profile: string, site: string) => change(profile, (sites) => [...new Set([...sites, site])]);
export const askAgain = (profile: string, site: string) => change(profile, (sites) => sites.filter((x) => x !== site));

export function useAlways(profile: string) {
  const [sites, setSites] = useState<string[]>([]);
  useEffect(() => {
    let gone = false;
    const read = () => void alwaysOn(profile).then((all) => { if (!gone) setSites(all); });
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
