import { isTheme } from "../../plugin/shared/themes.ts";
import { state } from "../core/state.ts";

// The same settings at sign-in, after a save and on the signed-in user's live stream.
export function prefsOf(uid: string) {
  const p = (uid && state.prefs?.[uid]) || {};
  return {
    theme: isTheme(p.theme) ? p.theme : ("original" as const),
    auto_archive: !!p.auto_archive,
    private_terminals: !!p.private_terminals,
    agent_thread_titles: !!p.agent_thread_titles,
  };
}
