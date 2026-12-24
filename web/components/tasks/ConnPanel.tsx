// What every connector's panel has, on Connectors: how it's doing with the button that checks or syncs it, whose it is,
// its own rows, and Remove and Edit at the foot, which are steps of the same modal.
import type { ReactNode } from "react";
import { ModalHead } from "../ModalForm.tsx";
import { SetRow, SetRows, StateText } from "../people/SetRows.tsx";
import type { RowState } from "../people/SetRows.tsx";
import { ConnectorBrand, SyncBtn, brandOf, closeForm, openForm, setConnUi } from "./connectors.tsx";
import type { ConnSeen, ConnectorCategory } from "./connectors.tsx";

// `sync`: what the button beside its status does; without it there's no such row (an MCP server's says only what's wrong,
// in its own). `children`: its rows. `after`: what's under them (an API one's APIs).
// `acts`: a button of its own at the foot (New machine). `editable`: not one of a kind this page doesn't know.
export function ConnPanel({ c, cat, state, sync, acts, editable = true, children, after }: { c: ConnSeen; cat: ConnectorCategory; state?: RowState; sync?: string; acts?: ReactNode; editable?: boolean; children?: ReactNode; after?: ReactNode }) {
  return (
    <>
      <ModalHead mark={<ConnectorBrand kind={brandOf(c)} cat={cat} size="sm" />} title={c.name} onClose={closeForm} />
      <div className="modal-body conn-panel" aria-label={c.name}>
        <SetRows>
          {sync ? (
            <SetRow
              name="Status"
              end={
                <>
                  <StateText state={state} />
                  <SyncBtn className="btn btn--sm" id={c.id} disabled={c.syncing || c.off}>
                    {sync}
                  </SyncBtn>
                </>
              }
            >
              {c.error ? <p className="auth-err">{c.error}</p> : null}
            </SetRow>
          ) : null}
          {children}
        </SetRows>
        {after}
      </div>
      <footer className="modal-f">
        <button className="btn set-red" type="button" onClick={() => setConnUi({ removing: c.id })}>
          Remove
        </button>
        <span className="modal-note" />
        {editable ? (
          <button className="btn" type="button" onClick={() => openForm(c.id)}>
            Edit
          </button>
        ) : null}
        {acts}
      </footer>
    </>
  );
}
