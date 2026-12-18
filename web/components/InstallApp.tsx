// Add-to-Home-Screen banner, sidebar action, modal guide, and Settings card for keeping agentbook
// handy as a mobile Home Screen app, desktop standalone app, pinned tab, or bookmark.
import { useState } from "react";
import { useApp } from "../lib/store.ts";
import { currentEdition } from "../lib/theme.ts";
import { closeDrawer } from "../lib/chrome.ts";
import { usePref } from "../lib/hooks.ts";
import { installGuide } from "../lib/install.ts";
import type { InstallStep } from "../lib/install.ts";
import { closeInstallDialog, openInstallDialog, triggerInstall, useInstall } from "../lib/install-store.ts";
import { toast } from "../lib/toast.ts";
import { Dialog } from "./Dialog.tsx";
import { Icon } from "./Icon.tsx";
import { SetCard, SetRow, SetRows } from "./people/SetRows.tsx";

function AppIcon({ size }: { size: number }) {
  const edition = useApp(currentEdition);
  const src = edition ? `./themes/icons/${edition.id}.png` : "./icons/scamper-192.png";
  return <img className="install-ico" src={src} alt="" width={size} height={size} />;
}

function appOriginUrl(): string {
  if (typeof window === "undefined") return "";
  return `${window.location.origin}/`;
}

async function copyAppLink(): Promise<boolean> {
  const url = appOriginUrl();
  if (!url) return false;
  try {
    await navigator.clipboard.writeText(url);
    toast("App link copied.");
    return true;
  } catch {
    const el = document.createElement("textarea");
    el.value = url;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    el.remove();
    toast(ok ? "App link copied." : "Copy the address from your browser bar.");
    return ok;
  }
}

async function runPrompt(): Promise<void> {
  const outcome = await triggerInstall();
  if (outcome === "accepted") toast("agentbook installed.");
  else if (outcome === "unavailable") openInstallDialog();
}

function StepText({ step }: { step: InstallStep }) {
  if (!step.shareIcon) return <>{step.text}</>;
  const parts = step.text.split("Share");
  if (parts.length < 2) return <>{step.text}</>;
  return (
    <>
      {parts[0]}
      <span className="install-inline-ico">
        <Icon name="share" />
        Share
      </span>
      {parts.slice(1).join("Share")}
    </>
  );
}

// Slim dismissible banner under the top bar: offers one-click install where the browser supports
// beforeinstallprompt, or concise add-to-Home-Screen / Dock / bookmark guidance. Hidden once
// running as a standalone installed app or dismissed.
export function InstallBanner() {
  const { prompt, standalone, installed, surface, mac, secure } = useInstall();
  const [dismissed, setDismissed] = usePref("installBannerDismissed", false);
  if (standalone || installed || dismissed) return null;
  const canPrompt = !!prompt && !surface.startsWith("ios-");
  const g = installGuide(surface, { canPrompt, mac, secure });
  return (
    <div className="install-banner" data-install-banner role="region" aria-label={g.bannerTitle}>
      <div className="install-banner-in">
        <AppIcon size={26} />
        <div className="install-copy">
          <b>{g.bannerTitle}</b>
          <span>
            {g.bannerShareIcon ? <StepText step={{ text: g.bannerHint, shareIcon: true }} /> : g.bannerHint}
          </span>
        </div>
        <div className="install-acts">
          {canPrompt ? (
            <>
              <button className="btn btn--dark btn--sm" type="button" data-install-trigger onClick={() => void runPrompt()}>
                {g.bannerButton}
              </button>
              {!g.mobile && (
                <button className="btn btn--line btn--sm" type="button" data-install-how onClick={openInstallDialog}>
                  More ways
                </button>
              )}
            </>
          ) : (
            <button className="btn btn--dark btn--sm" type="button" data-install-how onClick={openInstallDialog}>
              {g.bannerButton}
            </button>
          )}
          <button className="install-x" type="button" data-install-dismiss aria-label="Dismiss install banner" title="Dismiss" onClick={() => setDismissed(true)}>
            <Icon name="x" />
          </button>
        </div>
      </div>
    </div>
  );
}

// Quiet entry at the bottom of the sidebar and mobile menu drawer so app install / bookmark tips
// stay reachable after dismissing the banner.
export function InstallSidebarLink() {
  const { prompt, standalone, installed, surface, mac, secure } = useInstall();
  if (standalone || installed) return null;
  const canPrompt = !!prompt && !surface.startsWith("ios-");
  const g = installGuide(surface, { canPrompt, mac, secure });
  return (
    <li data-nav="install">
      <button
        className="nav-head nav-install"
        type="button"
        onClick={() => {
          closeDrawer();
          if (canPrompt) void runPrompt();
          else openInstallDialog();
        }}
      >
        <span className="ico">
          <Icon name={g.mobile ? "phone" : "download"} />
        </span>
        {g.sidebarLabel}
      </button>
    </li>
  );
}

// Modal with one-click install (when supported), platform-tailored steps, desktop pin/bookmark tips,
// and a one-click copyable app link.
export function InstallDialog() {
  const { prompt, standalone, installed, surface, mac, secure, dialogOpen } = useInstall();
  const [copied, setCopied] = useState(false);
  const canPrompt = !!prompt && !surface.startsWith("ios-");
  const g = installGuide(surface, { canPrompt, mac, secure });
  const url = appOriginUrl();

  const onCopy = async () => {
    if (await copyAppLink()) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <Dialog open={dialogOpen} onClose={closeInstallDialog} label={g.dialogTitle} className="viewer modal modal--install">
      <header className="viewer-h">
        <span className="viewer-t install-dlg-head">
          <AppIcon size={28} />
          <b>{g.dialogTitle}</b>
        </span>
        <button type="button" className="icon-btn" aria-label="Close" onClick={closeInstallDialog}>
          <Icon name="x" />
        </button>
      </header>
      <div className="modal-body">
        {standalone || installed ? (
          <section className="modal-sec">
            <p className="install-done">
              <Icon name="check" />
              <span>agentbook is already installed on this device.</span>
            </p>
          </section>
        ) : (
          <section className="modal-sec">
            <h4 className="install-sec-h">{g.appHeading}</h4>
            <p className="muted install-lead">{g.appLead}</p>
            {canPrompt ? (
              <div className="install-primary">
                <button className="btn btn--dark" type="button" data-install-trigger onClick={() => void runPrompt()}>
                  <Icon name="download" />
                  Install agentbook
                </button>
              </div>
            ) : (
              <ol className="install-steps">
                {g.steps.map((s, i) => (
                  <li key={i}>
                    <StepText step={s} />
                  </li>
                ))}
              </ol>
            )}
            {g.secureNote && <p className="muted install-note">{g.secureNote}</p>}
          </section>
        )}

        {!g.mobile && (
          <section className="modal-sec">
            <h4 className="install-sec-h">Pin or bookmark</h4>
            <ul className="install-tips">
              <li>
                <Icon name="pin" />
                <span>
                  <b>Pin this tab:</b> right-click this tab and choose <b>Pin</b> so it stays open on the left of your browser.
                </span>
              </li>
              <li>
                <Icon name="link" />
                <span>
                  <b>Bookmark it:</b> press <kbd>{g.bookmarkShortcut}</kbd> to save agentbook to your bookmarks bar.
                </span>
              </li>
            </ul>
          </section>
        )}

        {url && (
          <section className="modal-sec">
            <h4 className="install-sec-h">App address</h4>
            <div className="install-url">
              <code>{url}</code>
              <button className="btn btn--sm btn--line" type="button" onClick={() => void onCopy()}>
                <Icon name={copied ? "check" : "copy"} />
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}

// Card inside Settings (#set-app): installing the app, this agentbook's link, and the banner once it's dismissed.
export function InstallSettingsBox() {
  const { prompt, standalone, installed, surface, mac, secure } = useInstall();
  const [dismissed, setDismissed] = usePref("installBannerDismissed", false);
  const canPrompt = !!prompt && !surface.startsWith("ios-");
  const g = installGuide(surface, { canPrompt, mac, secure });
  const has = standalone || installed;
  // Firefox and the rest install nothing: what they can do is pin or bookmark.
  const name = g.mobile ? "Home Screen app" : surface === "desktop-firefox" || surface === "desktop-other" ? g.sidebarLabel : "Desktop app";
  return (
    <SetCard id="app" title="App">
      <SetRows>
        <SetRow
          name={name}
          end={
            has ? (
              "Installed"
            ) : (
              <button className="btn btn--sm" type="button" onClick={() => (canPrompt ? void runPrompt() : openInstallDialog())}>
                {canPrompt ? "Install" : "Show steps"}
              </button>
            )
          }
        />
        <SetRow
          name="Link"
          sub={<code>{window.location.host}</code>}
          end={
            <button className="btn btn--sm" type="button" aria-label="Copy link" onClick={() => void copyAppLink()}>
              Copy
            </button>
          }
        />
        {dismissed && !has ? (
          <SetRow
            name="Install banner"
            end={
              <button className="btn btn--sm" type="button" aria-label="Show install banner" onClick={() => setDismissed(false)}>
                Show
              </button>
            }
          />
        ) : null}
      </SetRows>
    </SetCard>
  );
}
