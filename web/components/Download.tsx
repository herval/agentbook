// Download, in an artifact's head and a doc's: as one HTML file any browser opens (server/api/alone.ts), as its own
// files when there's more to it, and as an Open Relics package (server/api/packages.ts).
import type { ReactNode } from "react";
import { Icon } from "./Icon.tsx";
import type { IconName } from "./Icon.tsx";
import { Menu } from "./Menu.tsx";

// `at`: its download's address. `own`: what its own files come as, when that isn't one HTML file.
export function Download({ at, own, button }: { at: string; own?: "Excel (.xlsx)" | "Files (.zip)"; button: ReactNode }) {
  const rows: { icon: IconName; label: string; href: string }[] = [
    { icon: "globe", label: "HTML (.html)", href: `${at}?as=html` },
    ...(own ? [{ icon: own === "Excel (.xlsx)" ? ("sheet" as const) : ("code" as const), label: own, href: at }] : []),
    { icon: "inbox", label: "Open Relics (.relic)", href: `${at}?as=relic` },
  ];
  return (
    <Menu className="at-menu at-down" label="Download" title="Download" button={button}>
      {(close) =>
        rows.map((x) => (
          <a key={x.label} className="fb-row" role="menuitem" href={x.href} download onClick={close}>
            <Icon name={x.icon} />
            <span className="fb-nm">{x.label}</span>
          </a>
        ))
      }
    </Menu>
  );
}
