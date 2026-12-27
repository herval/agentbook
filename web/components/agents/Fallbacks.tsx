// The profile's Fallbacks card (plugin/shared/fallbacks.ts): who takes this agent's threads over, in order, when it can't
// go on, and whether that happens by itself. Agents of its own machine, as that one starts them. Its owner's only.
import { useEffect, useRef, useState } from "react";
import { MAX_FALLBACKS, outOf, samePick } from "../../../plugin/shared/fallbacks.ts";
import type { FallbackPick, Fallbacks, Limit } from "../../../plugin/shared/fallbacks.ts";
import { DEFAULT_KIND, hiddenAgent, kindCaps } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { dragBy } from "../../lib/drag.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import { Avatar } from "../Avatar.tsx";
import { launchEffort, launchModel } from "../bar/compose-state.ts";
import { effortSetting, SettingsChip } from "../bar/SettingsChip.tsx";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import { whenBack } from "../post/Fallback.tsx";
import type { AgentRow } from "./types.ts";

const NONE: Fallbacks = { list: [], auto: true };
const canTake = (x: AgentRow) => !!kindCaps(x.kind || DEFAULT_KIND)?.guests;

// Each one's usage limits, read as the card opens and as one is added.
function useOuts(list: FallbackPick[]): (p: FallbackPick) => string | null {
  const [limits, setLimits] = useState<Record<string, Limit[]>>({});
  const ids = [...new Set(list.map((p) => p.agent))].filter((id) => kindCaps(agentOf(id).kind)?.limits).join("\n");
  useEffect(() => {
    let on = true;
    for (const id of ids ? ids.split("\n") : [])
      fetch(`/api/agents/${encodeURIComponent(id)}/limits`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => on && d?.limits && setLimits((was) => ({ ...was, [id]: d.limits })))
        .catch(() => {});
    return () => {
      on = false;
    };
  }, [ids]);
  return (p) => {
    const out = outOf(limits[p.agent], p.model || agentOf(p.agent).models?.default);
    return out ? (out.resets ? `Out until ${whenBack(out.resets)}` : "Out of usage") : null;
  };
}

export function FallbacksCard({ agent: a }: { agent: AgentRow }) {
  const agents = useApp((s) => s.data?.agents) as AgentRow[] | undefined;
  // As picked here, until the machine has it.
  const [draft, setDraft] = useState<Fallbacks | null>(null);
  const kept = a.fallbacks || NONE;
  useEffect(() => setDraft(null), [JSON.stringify(kept)]);
  const { list, auto } = draft || kept;
  const outs = useOuts(list);
  const rows = useRef<HTMLOListElement>(null);
  if (a.mine === false || !canTake(a)) return null;

  async function save(next: Fallbacks) {
    setDraft(next);
    const r = await post(`/api/agents/${encodeURIComponent(a.id)}/fallbacks`, next).catch(() => null);
    if (!r?.ok) setDraft(null);
  }
  const put = (to: FallbackPick[]) => save({ list: to, auto: list.length ? auto : true });
  const change = (i: number, p: FallbackPick) => !list.some((x, j) => j !== i && samePick(x, p)) && put(list.map((x, j) => (j === i ? p : x)));
  const move = (i: number, j: number) => {
    if (i === j || !list[j]) return;
    const to = [...list];
    to.splice(j, 0, ...to.splice(i, 1));
    void put(to);
  };

  const there = (agents || []).filter((x) => x.mine !== false && x.machine === a.machine && !hiddenAgent(x) && canTake(x));
  // One as it's added: the agent on its default model, or, for one that's here already and this agent itself, on the
  // first model that isn't.
  const fresh = (id: string): FallbackPick | null => {
    const m = agentOf(id).models;
    const all = [...(id === a.id ? [] : [{ agent: id }]), ...(m?.list || []).filter((x) => x.id !== m?.default).map((x) => ({ agent: id, model: x.id }))];
    return all.find((p) => !list.some((x) => samePick(x, p))) || null;
  };
  const addable = there.filter((x) => fresh(x.id));

  // The grip: dragged, or moved with the arrow keys.
  function drag(e: React.PointerEvent<HTMLButtonElement>, i: number) {
    const els = [...(rows.current?.children || [])] as HTMLElement[];
    const row = els[i];
    if (!row || els.length < 2) return;
    e.preventDefault();
    const h = row.offsetHeight + 2;
    const y = e.clientY;
    let j = i;
    row.classList.add("is-drag");
    dragBy(
      e.currentTarget,
      e.pointerId,
      (ev) => {
        const dy = Math.max(-i * h, Math.min((els.length - 1 - i) * h, ev.clientY - y));
        j = i + Math.round(dy / h);
        els.forEach((el, k) => {
          el.style.transform = k === i ? `translateY(${dy}px)` : k > i && k <= j ? `translateY(${-h}px)` : k < i && k >= j ? `translateY(${h}px)` : "";
        });
      },
      (letGo) => {
        row.classList.remove("is-drag");
        for (const el of els) el.style.transform = "";
        if (letGo) move(i, j);
      },
    );
  }

  return (
    <section className="card box fbk-card">
      <h3>Fallbacks</h3>
      {list.length ? (
        <ol className="fbk" ref={rows}>
          {list.map((p, i) => {
            const x = agentOf(p.agent);
            const model = launchModel(p.agent, { [p.agent]: p.model || "" });
            const effort = launchEffort(p.agent, { [p.agent]: p.model || "" }, { [p.agent]: p.effort || "" });
            const runs = [model?.shown, effort && effort.at >= 0 ? effort.shown.replace(/^./, (c) => c.toUpperCase()) : ""].filter(Boolean).join(" · ");
            const out = outs(p);
            const { model: _m, effort: _e, ...bare } = p;
            const settings = [
              { key: "agent", label: "Agent", face: <span className="opt-v">{x.name}</span>, rows: there.map((y) => ({ value: y.id, text: y.name, face: <Avatar agent={y.id} size="av--xs" />, on: y.id === p.agent, off: y.id !== p.agent && !fresh(y.id) })), onPick: (id: string) => id !== p.agent && fresh(id) && change(i, fresh(id)) },
              ...(model ? [{ key: "model", label: "Model", face: <span className="opt-v">{model.shown}</span>, rows: model.rows, find: model.rows.length > 12, what: "model", onPick: (m: string) => change(i, { ...bare, ...(m ? { model: m } : {}) }) }] : []),
              ...(effort ? [effortSetting(effort.rows, (e) => change(i, { ...bare, ...(p.model ? { model: p.model } : {}), ...(e ? { effort: e } : {}) }))] : []),
            ];
            return (
              <li className="fbk-row" key={`${p.agent} ${p.model || ""}`} data-fbk={i}>
                <button
                  className="fbk-grip"
                  type="button"
                  title="Reorder"
                  aria-label={`Reorder ${x.name}`}
                  onPointerDown={(e) => drag(e, i)}
                  onKeyDown={(e) => {
                    const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
                    if (!d) return;
                    e.preventDefault();
                    move(i, i + d);
                    const at = i + d;
                    requestAnimationFrame(() => rows.current?.querySelector<HTMLElement>(`[data-fbk="${at}"] .fbk-grip`)?.focus());
                  }}
                >
                  <Icon name="grip" />
                </button>
                <SettingsChip
                  id={`fbk-${i}`}
                  says={[x.name, runs].filter(Boolean).join(", ")}
                  title=""
                  face={
                    <>
                      <Avatar agent={p.agent} size="av--sm" />
                      <span className="fbk-t">
                        <b>{x.name}</b> <span>{runs}</span>
                      </span>
                    </>
                  }
                  settings={settings}
                />
                {out && <span className="fbk-out">{out}</span>}
                <button className="icon-btn" type="button" title="Remove" aria-label={`Remove ${x.name}`} onClick={() => put(list.filter((_, j) => j !== i))}>
                  <Icon name="x" />
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="fbk-none">No fallbacks yet.</p>
      )}
      {list.length < MAX_FALLBACKS && addable.length > 0 && (
        <MenuPick
          id="fbk-add"
          label="Add fallback"
          title=""
          none
          cls="fbk-add"
          btnClass="btn btn--line btn--sm"
          face={
            <>
              <Icon name="plus" />
              Add fallback
            </>
          }
          rows={addable.map((x) => ({ value: x.id, text: x.name, face: <Avatar agent={x.id} size="av--xs" />, note: x.id === a.id ? "another model" : "" }))}
          onPick={(id) => fresh(id) && put([...list, fresh(id)])}
        />
      )}
      {list.length > 0 && (
        <label className="switch">
          <b>Switch automatically</b>
          <input type="checkbox" role="switch" checked={auto} onChange={(e) => save({ list, auto: e.target.checked })} />
          <span className="track" aria-hidden="true" />
        </label>
      )}
    </section>
  );
}
