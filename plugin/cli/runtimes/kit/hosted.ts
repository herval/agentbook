// What an agent whose app runs its conversations in Codex needs to tell which of them a Codex thread is (runsIn).

import fs from "node:fs";

// Whether a conversation's folder and a Codex thread's are the same one: Codex resolves the links in a folder's path,
// and the app keeps it as it was given. One the app has no folder for fits any.
export const sameFolder = (mine: string, codexs: string) => {
  try {
    return !mine || fs.realpathSync(mine) === fs.realpathSync(codexs);
  } catch {
    return mine === codexs;
  }
};
