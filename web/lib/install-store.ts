// Browser install-prompt lifecycle and zustand store (web-only; pure detection lives in install.ts).
import { create } from "zustand";
import { detectSurface, isMac, isStandalone } from "./install.ts";
import type { InstallEnv, InstallSurface } from "./install.ts";
import { shell } from "./shell.ts";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export interface InstallState {
  prompt: BeforeInstallPromptEvent | null;
  standalone: boolean;
  installed: boolean;
  surface: InstallSurface;
  mac: boolean;
  secure: boolean;
  dialogOpen: boolean;
}

function browserEnv(): InstallEnv {
  return {
    userAgent: navigator.userAgent || "",
    platform: navigator.platform || "",
    maxTouchPoints: navigator.maxTouchPoints || 0,
    standalone: !!shell() || (navigator as Navigator & { standalone?: boolean }).standalone,
    matchMedia: typeof window.matchMedia === "function" ? (q) => window.matchMedia(q) : undefined,
    referrer: document.referrer || "",
    isSecureContext: window.isSecureContext,
  };
}

function initialState(): InstallState {
  const env = browserEnv();
  return {
    prompt: null,
    standalone: isStandalone(env),
    installed: false,
    surface: detectSurface(env),
    mac: isMac(env),
    secure: env.isSecureContext !== false,
    dialogOpen: false,
  };
}

export const useInstall = create<InstallState>(initialState);

let initialized = false;
// Attach beforeinstallprompt before React mounts so an early browser event is not missed.
export function initInstall(): void {
  if (initialized) return;
  initialized = true;
  useInstall.setState(initialState());
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    useInstall.setState({ prompt: e as BeforeInstallPromptEvent });
  });
  window.addEventListener("appinstalled", () => {
    useInstall.setState({ installed: true, prompt: null, dialogOpen: false });
  });
  if (typeof window.matchMedia === "function") {
    const mq = window.matchMedia("(display-mode: standalone)");
    const sync = () => useInstall.setState({ standalone: isStandalone(browserEnv()) });
    mq.addEventListener?.("change", sync);
  }
}

export async function triggerInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const prompt = useInstall.getState().prompt;
  if (!prompt) return "unavailable";
  useInstall.setState({ prompt: null });
  await prompt.prompt();
  const choice = await prompt.userChoice;
  if (choice.outcome === "accepted") useInstall.setState({ installed: true, dialogOpen: false });
  return choice.outcome;
}

export const openInstallDialog = () => useInstall.setState({ dialogOpen: true });
export const closeInstallDialog = () => useInstall.setState({ dialogOpen: false });
