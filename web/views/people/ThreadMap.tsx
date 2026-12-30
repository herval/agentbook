// The thread map (components/people/Rings.tsx) on a page of its own, as wide as the window: #/people/<you>/settings/stats/map,
// from Settings › Stats. Someone else's address of one is their profile.
import { Rings } from "../../components/people/Rings.tsx";
import { RangePick, useRange } from "../../components/people/StatsPlot.tsx";
import { statsHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { PersonPage } from "./PersonPage.tsx";

export function ThreadMap() {
  const { id } = useRoute();
  const mine = useApp((s) => s.me?.username === id);
  const [range] = useRange();
  if (!mine) return <PersonPage />;
  return (
    <div className="rg-page">
      <header className="rg-head">
        <div className="crumbs">
          <a href={statsHref()}>Stats</a>
          <span className="sep">/</span>
          <h1>Thread map</h1>
        </div>
        <RangePick />
      </header>
      <main className="card box">
        <Rings range={range} />
      </main>
    </div>
  );
}
