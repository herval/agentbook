// What every connector's card has, on Connectors: a row with its mark, its name, whose it is, how it's doing and what
// you do with it (check or sync it, a new machine on a cloud, Edit, and the rest under ⋯), then its facts on a line.
import type { ReactNode } from "react";
import { Icon } from "../Icon.tsx";
import { Menu } from "../Menu.tsx";
import { CATEGORY_TAG, ConnectorBrand, SyncBtn, openForm, removeConnector } from "./connectors.tsx";
import type { ConnSeen, ConnectorCategory } from "./connectors.tsx";

export type Tone = "ok" | "warn" | "err" | "idle";

export function CatTag({ cat }: { cat: ConnectorCategory }) {
  return <span className={`cn-tag${cat === "tasks" ? "" : ` cn-tag--${cat}`}`}>{CATEGORY_TAG[cat]}</span>;
}
export function Fact({ k, wide, children }: { k: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`cl-fact${wide ? " cl-fact--wide" : ""}`}>
      <span className="cn-kv-k">{k}</span>
      <span className="cn-kv-v">{children}</span>
    </div>
  );
}
// A row of a card's ⋯ menu: a button, or a link out.
export interface MenuRow {
  label: string;
  href?: string;
  run?: () => void;
}

// `sub`: whose it is, under its name. `sync`: what its round arrow does. `make`: its dark button (New machine).
// `children`: its facts. `body`: what comes before them (an API one's switches). `after`: what needs you, and the rest.
export function ConnCard({ c, cat, sub, tone, status, sync, make, editable = true, menu = [], body, children, after }: { c: ConnSeen; cat: ConnectorCategory; sub?: ReactNode; tone: Tone; status: string; sync: string; make?: ReactNode; editable?: boolean; menu?: MenuRow[]; body?: ReactNode; children?: ReactNode; after?: ReactNode }) {
  const mod = tone === "idle" ? "" : `--${tone}`;
  return (
    <article className="card cl-card" aria-label={c.name}>
      <div className="cl-head">
        <ConnectorBrand kind={c.kind} cat={cat} />
        <div className="cl-title">
          <div className="cl-title-row">
            <b>{c.name}</b>
            <CatTag cat={cat} />
          </div>
          {sub ? (
            <span className="cl-sub" title={typeof sub === "string" ? sub : undefined}>
              {sub}
            </span>
          ) : null}
        </div>
        <span className={`cn-st${mod && ` cn-st${mod}`}`} title={status}>
          <i className={`cn-dot${mod && ` cn-dot${mod}`}`} />
          <span>{status}</span>
        </span>
        <div className="cl-acts">
          <SyncBtn className="cl-ib" id={c.id} disabled={c.syncing || c.off} title={sync} aria-label={`${sync}: ${c.name}`}>
            <Icon name="sync" />
          </SyncBtn>
          {make}
          {editable ? (
            <button className="btn" type="button" aria-label={`Edit ${c.name}`} onClick={() => openForm(c.id)}>
              <Icon name="pencil" />
              Edit
            </button>
          ) : null}
          <Menu className="cn-more" menuClass="fb-menu cn-more-menu" label={`More actions for ${c.name}`} title="More" button={<Icon name="dots" />}>
            {(close) => (
              <>
                {menu.map((m) =>
                  m.href ? (
                    <a key={m.label} className="fb-row" href={m.href} target="_blank" rel="noopener" onClick={close}>
                      <Icon name="external" />
                      {m.label}
                    </a>
                  ) : (
                    <button
                      key={m.label}
                      type="button"
                      className="fb-row"
                      onClick={() => {
                        close();
                        m.run?.();
                      }}
                    >
                      <Icon name="external" />
                      {m.label}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  className="fb-row fb-row--warn"
                  onClick={() => {
                    close();
                    removeConnector(c.id);
                  }}
                >
                  <Icon name="x" />
                  Remove
                </button>
              </>
            )}
          </Menu>
        </div>
      </div>
      {c.error ? <p className="auth-err cl-in">{c.error}</p> : null}
      {body ? <div className="cl-in">{body}</div> : null}
      {children ? <div className="cl-in cl-facts">{children}</div> : null}
      {after}
    </article>
  );
}
