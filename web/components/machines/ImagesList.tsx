// Your images, on the boat connector's card (Connectors): a pill each, with its build status and its machines, and New
// image, which asks its name in a modal and goes to its page.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { summaryState } from "../../lib/images.ts";
import type { ImageSummary, ImageView } from "../../lib/images.ts";
import { go } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Dialog } from "../Dialog.tsx";
import { MODAL_SMALL, ModalForm, ModalSec, useFocusFirst } from "../ModalForm.tsx";
import { ConnectorBrand, Field } from "../tasks/connectors.tsx";
import { Fact } from "../tasks/ConnCard.tsx";

const enc = encodeURIComponent;

function imageDot(i: ImageSummary): string {
  if (i.state === "building" || i.state === "saving") return "warn";
  if (i.state === "failed") return "err";
  if (i.built) return "ok";
  return "";
}

export function ImagesList({ connector }: { connector: string }) {
  const images = useApp((s) => s.data?.images);
  const machines = useApp((s) => s.data?.machines);
  const [adding, setAdding] = useState(false);
  const mine = (images || []).filter((i) => i.connector === connector);
  const add = (
    <button className="link-btn" type="button" onClick={() => setAdding(true)}>
      New image
    </button>
  );
  return (
    <>
      <Fact k={`Images${mine.length ? ` (${mine.length})` : ""}`} wide>
        {mine.length ? (
          <span className="cn-imgs">
            {mine.map((i) => {
              const n = (machines || []).filter((m) => m.cloud?.image === i.id).length;
              const dot = imageDot(i);
              const meta = i.state === "building" || i.state === "saving" ? "building" : i.state === "failed" ? "failed" : n ? `${n} ${n === 1 ? "machine" : "machines"}` : summaryState(i);
              return (
                <a key={i.id} className="cn-img-pill" href={`#/images/${enc(i.id)}`} title={`${i.name}: ${summaryState(i)}`}>
                  <i className={`cn-dot${dot ? ` cn-dot--${dot}` : ""}`} />
                  <span>{i.name}</span>
                  <small>{meta}</small>
                </a>
              );
            })}
            {add}
          </span>
        ) : (
          <>None yet (uses Basic) · {add}</>
        )}
      </Fact>
      <Dialog open={adding} onClose={() => setAdding(false)} label="New image" className={MODAL_SMALL}>
        <NewImage connector={connector} onClose={() => setAdding(false)} />
      </Dialog>
    </>
  );
}

function NewImage({ connector, onClose }: { connector: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useFocusFirst();
  return (
    <ModalForm
      mark={<ConnectorBrand kind="boat" cat="cloud" size="sm" />}
      title="New image"
      onClose={onClose}
      formRef={ref}
      onSubmit={async (e) => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name") || "").trim();
        if (!name || busy) return;
        setBusy(true);
        setErr("");
        const r = await post<{ image: ImageView }>("/api/images", { name, connector, def: {} });
        setBusy(false);
        if (!r.ok) return setErr(r.data.error || "Couldn't make it.");
        onClose();
        go(`#/images/${enc(r.data.image.id)}`);
      }}
      acts={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--dark" type="submit" disabled={busy}>
            {busy ? "Creating…" : "Create"}
          </button>
        </>
      }
    >
      <ModalSec>
        <Field name="name" label="Name" type="text" placeholder="node-and-postgres" maxLength={60} autoComplete="off" spellCheck={false} required />
        {err ? (
          <p className="auth-err" role="alert">
            {err}
          </p>
        ) : null}
      </ModalSec>
    </ModalForm>
  );
}
