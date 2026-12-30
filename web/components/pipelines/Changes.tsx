// What was done to a pipeline, in words (steps.ts's done): what an agent changed that was asked to (AskBox.tsx), and what
// each version of one has that the one before didn't (Versions.tsx).
import type { Done } from "./steps.ts";

// The changes said one by one. More than that, the row shows.
const SAID = 3;
export const Changes = ({ all }: { all: Done[] }) => (
  <span className="pw-changes">
    {all.slice(0, SAID).map((x, i) => <Said key={i} {...x} />)}
    {all.length > SAID && <span>{all.length - SAID} more</span>}
  </span>
);
const Said = ({ did, name, after, to }: Done) => (
  <span>
    {did} <b>{name}</b>
    {after && <> after <b>{after}</b></>}
    {to && (did === "Renamed" ? <> to <b>{to}</b></> : `: ${to}`)}
  </span>
);
