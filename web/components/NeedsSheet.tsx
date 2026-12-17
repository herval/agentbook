// What needs you, on a phone, where the Feed's right column doesn't fit: a yellow pill at the bottom left of the Feed,
// across from the pencil, with how many, and the sheet it opens, which the menu opens too (PhoneMenu.tsx). With nothing
// waiting there's no pill.
import { useEffect } from "react";
import { closeDrawer, NARROW, setChrome, useChrome, useMedia } from "../lib/chrome.ts";
import { ComingUp } from "../views/feed/ComingUp.tsx";
import { NeedsRailCard } from "../views/feed/NeedsRailCard.tsx";
import { useBellLists } from "./bar/bell.ts";
import { Icon } from "./Icon.tsx";
import { Sheet } from "./Sheet.tsx";

const close = () => setChrome({ needsOpen: false });
export function openNeeds() {
  closeDrawer();
  setChrome({ needsOpen: true });
}
export const needYou = (n: number) => (n === 1 ? "needs you" : "need you");

export function NeedsPill() {
  const { needs } = useBellLists();
  const narrow = useMedia(NARROW);
  if (!narrow || !needs) return null;
  return (
    <button className="needs-pill" type="button" aria-haspopup="dialog" onClick={openNeeds}>
      <Icon name="bell" />
      {needs} {needYou(needs)}
    </button>
  );
}

export function NeedsSheet() {
  const open = useChrome((c) => c.needsOpen);
  const narrow = useMedia(NARROW);
  const { needs } = useBellLists();
  const shows = open && narrow && needs > 0;
  // The last one answered, or the window widened: closed, so the next one to come doesn't open it.
  useEffect(() => {
    if (open && !shows) close();
  }, [open, shows]);
  if (!shows) return null;
  return (
    <Sheet label="Needs you" onClose={close}>
      <div className="needs-sheet" onClick={(e) => (e.target as HTMLElement).closest("a[href], .rail-h-act") && close()}>
        <NeedsRailCard all />
        <ComingUp />
      </div>
    </Sheet>
  );
}
