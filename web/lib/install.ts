// Pure platform detection and tailored guidance for adding agentbook to a mobile Home Screen
// or keeping it pinned as a desktop web app, Dock app, or bookmark.

export type InstallSurface =
  | "ios-safari"
  | "ios-other"
  | "android-chromium"
  | "android-firefox"
  | "android-other"
  | "desktop-chrome"
  | "desktop-edge"
  | "desktop-safari"
  | "desktop-firefox"
  | "desktop-other";

export interface InstallEnv {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  matchMedia?: (q: string) => { matches: boolean };
  referrer?: string;
  isSecureContext?: boolean;
}

export interface InstallStep {
  text: string;
  shareIcon?: boolean;
}

export interface InstallGuide {
  mobile: boolean;
  bannerTitle: string;
  bannerHint: string;
  bannerShareIcon?: boolean;
  bannerButton: string;
  sidebarLabel: string;
  dialogTitle: string;
  appHeading: string;
  appLead: string;
  steps: InstallStep[];
  secureNote?: string;
  bookmarkShortcut: string;
}

export function isStandalone(env: InstallEnv): boolean {
  if (env.standalone) return true;
  if (env.referrer?.startsWith("android-app://")) return true;
  const mm = env.matchMedia;
  if (!mm) return false;
  return (
    mm("(display-mode: standalone)").matches ||
    mm("(display-mode: window-controls-overlay)").matches ||
    mm("(display-mode: minimal-ui)").matches
  );
}

export function isMac(env: InstallEnv): boolean {
  const p = env.platform || "";
  const ua = env.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return false;
  if (p === "MacIntel" && (env.maxTouchPoints || 0) > 1) return false;
  return /Mac/i.test(p) || /Macintosh|Mac OS X/i.test(ua);
}

export function detectSurface(env: InstallEnv): InstallSurface {
  const ua = env.userAgent || "";
  const iPadDesktop = env.platform === "MacIntel" && (env.maxTouchPoints || 0) > 1;
  const ios = /iPhone|iPad|iPod/i.test(ua) || iPadDesktop;
  if (ios) {
    if (/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua)) return "ios-other";
    if (/Safari\//i.test(ua)) return "ios-safari";
    return "ios-other";
  }
  if (/Android/i.test(ua)) {
    if (/Firefox\//i.test(ua)) return "android-firefox";
    if (/Chrome\/|Chromium\/|EdgA\/|SamsungBrowser\/|OPR\//i.test(ua)) return "android-chromium";
    return "android-other";
  }
  if (/Edg\//i.test(ua)) return "desktop-edge";
  if (/Firefox\//i.test(ua)) return "desktop-firefox";
  if (/Chrome\/|Chromium\/|OPR\//i.test(ua)) return "desktop-chrome";
  if (/Safari\//i.test(ua)) return "desktop-safari";
  return "desktop-other";
}

export function isMobileSurface(surface: InstallSurface): boolean {
  return surface.startsWith("ios-") || surface.startsWith("android-");
}

export function installGuide(surface: InstallSurface, opts: { canPrompt: boolean; mac: boolean; secure: boolean }): InstallGuide {
  const bookmarkShortcut = opts.mac ? "⌘D" : "Ctrl+D";
  const secureNote = !opts.secure && (surface === "desktop-chrome" || surface === "desktop-edge" || surface === "android-chromium")
    ? "Browser app install requires HTTPS or localhost."
    : undefined;

  if (surface === "ios-safari") {
    return {
      mobile: true,
      bannerTitle: "Add agentbook to your Home Screen",
      bannerHint: "Tap Share → Add to Home Screen",
      bannerShareIcon: true,
      bannerButton: "How",
      sidebarLabel: "Add to Home Screen",
      dialogTitle: "Add to Home Screen",
      appHeading: "Open full screen like an app",
      appLead: "Adding agentbook to your Home Screen gives it its own icon and hides Safari's browser bars.",
      steps: [
        { text: "Tap the Share button in Safari's toolbar.", shareIcon: true },
        { text: 'Scroll down and tap "Add to Home Screen".' },
        { text: 'Tap "Add" in the top right.' },
      ],
      bookmarkShortcut,
    };
  }

  if (surface === "ios-other") {
    return {
      mobile: true,
      bannerTitle: "Add agentbook to your Home Screen",
      bannerHint: 'Tap Share, then "Add to Home Screen", or open in Safari.',
      bannerShareIcon: true,
      bannerButton: "How",
      sidebarLabel: "Add to Home Screen",
      dialogTitle: "Add to Home Screen",
      appHeading: "Open full screen like an app",
      appLead: "Add agentbook from the Share menu, or copy the link and open it in Safari for full-screen app mode.",
      steps: [
        { text: "Tap the Share button in the address bar.", shareIcon: true },
        { text: 'Tap "Add to Home Screen" (or open this link in Safari if it isn\'t listed).' },
        { text: 'Tap "Add" to put agentbook on your Home Screen.' },
      ],
      bookmarkShortcut,
    };
  }

  if (surface === "android-chromium") {
    return {
      mobile: true,
      bannerTitle: "Add agentbook to your Home Screen",
      bannerHint: opts.canPrompt ? "Opens full screen like an app." : 'Open the browser menu (⋮) and tap "Add to Home Screen".',
      bannerButton: opts.canPrompt ? "Add" : "How",
      sidebarLabel: opts.canPrompt ? "Install app" : "Add to Home Screen",
      dialogTitle: "Add to Home Screen",
      appHeading: "Install as an app",
      appLead: "agentbook gets its own Home Screen icon and opens without browser bars.",
      steps: [
        { text: "Tap the browser menu (⋮) in the top right." },
        { text: 'Tap "Install app" or "Add to Home Screen".' },
        { text: 'Confirm "Install" to add it to your Home Screen.' },
      ],
      secureNote,
      bookmarkShortcut,
    };
  }

  if (surface === "android-firefox" || surface === "android-other") {
    return {
      mobile: true,
      bannerTitle: "Add agentbook to your Home Screen",
      bannerHint: 'Open the browser menu and tap "Add app to Home screen".',
      bannerButton: "How",
      sidebarLabel: "Add to Home Screen",
      dialogTitle: "Add to Home Screen",
      appHeading: "Open from your Home Screen",
      appLead: "Add a shortcut to your Home Screen so agentbook is always one tap away.",
      steps: [
        { text: "Tap the browser menu (⋮)." },
        { text: 'Tap "Add app to Home screen" (or "Add to Home Screen").' },
        { text: "Confirm to place agentbook on your Home Screen." },
      ],
      bookmarkShortcut,
    };
  }

  if (surface === "desktop-safari") {
    return {
      mobile: false,
      bannerTitle: "Keep agentbook in your Dock",
      bannerHint: `Choose File → Add to Dock, or bookmark it with ${bookmarkShortcut}.`,
      bannerButton: "How",
      sidebarLabel: "Add to Dock",
      dialogTitle: "Keep agentbook handy",
      appHeading: "Add to your Dock",
      appLead: "Safari can turn agentbook into a standalone macOS web app in its own window.",
      steps: [
        { text: 'In Safari\'s menu bar, choose File → "Add to Dock…"' },
        { text: 'Click "Add" to keep agentbook in your Dock and Applications.' },
      ],
      bookmarkShortcut,
    };
  }

  if (surface === "desktop-edge") {
    return {
      mobile: false,
      bannerTitle: opts.canPrompt ? "Install agentbook as an app" : "Keep agentbook handy",
      bannerHint: opts.canPrompt ? "Opens in its own window and pins to your Dock or taskbar." : `Install as an Edge app, pin this tab, or bookmark with ${bookmarkShortcut}.`,
      bannerButton: opts.canPrompt ? "Install" : "How",
      sidebarLabel: opts.canPrompt ? "Install app" : "Install or pin app",
      dialogTitle: "Keep agentbook handy",
      appHeading: "Install as a desktop app",
      appLead: "Run agentbook in its own window without browser tabs and pin it to your Dock or taskbar.",
      steps: [
        { text: "Click the app install icon in the right side of the address bar, or open Edge's menu (···)." },
        { text: 'Choose Apps → "Install this site as an app".' },
        { text: 'Click "Install" to add agentbook to your apps.' },
      ],
      secureNote,
      bookmarkShortcut,
    };
  }

  if (surface === "desktop-chrome") {
    return {
      mobile: false,
      bannerTitle: opts.canPrompt ? "Install agentbook as an app" : "Keep agentbook handy",
      bannerHint: opts.canPrompt ? "Opens in its own window and pins to your Dock or taskbar." : `Install as a Chrome app, pin this tab, or bookmark with ${bookmarkShortcut}.`,
      bannerButton: opts.canPrompt ? "Install" : "How",
      sidebarLabel: opts.canPrompt ? "Install app" : "Install or pin app",
      dialogTitle: "Keep agentbook handy",
      appHeading: "Install as a Chrome app",
      appLead: "Run agentbook in its own window without browser tabs and pin it to your Dock or taskbar.",
      steps: [
        { text: "Click the install icon in the right side of the address bar, or open Chrome's menu (⋮)." },
        { text: 'Choose "Cast, save, and share" → "Install page as app…"' },
        { text: 'Click "Install" to launch agentbook in its own window.' },
      ],
      secureNote,
      bookmarkShortcut,
    };
  }

  return {
    mobile: false,
    bannerTitle: "Keep agentbook handy",
    bannerHint: `Pin this tab or bookmark it with ${bookmarkShortcut} so it stays one click away.`,
    bannerButton: "How",
    sidebarLabel: "Pin or bookmark",
    dialogTitle: "Keep agentbook handy",
    appHeading: "Keep it one click away",
    appLead: "Pin this tab or save a bookmark, or open agentbook in Chrome, Edge, or Safari to install it as a standalone app.",
    steps: [
      { text: `Bookmark this page with ${bookmarkShortcut} to keep it in your bookmarks bar.` },
      { text: 'Right-click this browser tab and choose "Pin Tab" so it stays open.' },
    ],
    bookmarkShortcut,
  };
}
