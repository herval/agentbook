// Starting the app server (main.ts), a program apart that reads its own code and its folder, and writes only its folder
// (../apart/spawn.ts). agentbook-cli hands this to the page (../shared/connected-apps/process.ts).

import { apartArgs, spawnApart } from "../apart/spawn.ts";
import type { AppServer, AppsHost } from "../shared/connected-apps/process.ts";

export const appServerArgs = (dir: string): string[] => apartArgs(dir, "appserver", ["shared/connected-apps"]);
export const spawnAppServer: AppsHost["spawn"] = (o): AppServer => spawnApart({ name: "apps", args: appServerArgs, ...o });
