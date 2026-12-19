// Your images, on the boat connector's panel (Connectors): a row each, with its build status or its machines, and New
// image, a step that asks its name and goes to its page.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { summaryState } from "../../lib/images.ts";
import type { ImageSummary, ImageView } from "../../lib/images.ts";
import { go } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { ModalForm, ModalSec, useFocusFirst } from "../ModalForm.tsx";
import type { ModalStep } from "../ModalForm.tsx";
import { SetRow } from "../people/SetRows.tsx";
import { ConnectorBrand, Field, setConnUi } from "../tasks/connectors.tsx";

const enc = encodeURIComponent;

function stateOf(i: ImageSummary, machines: number) {
  if (i.state === "building" || i.state === "saving") return "Building";
  if (i.state === "failed") return <span className="chip chip--bad">Build failed</span>;
  return machines ? plural(machines, "machine") : cap(summaryState(i));
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function ImagesRow({ connector }: { connector: string }) {
  const images = useApp((s) => s.data?.images);
  const machines = useApp((s) => s.data?.machines);
  const mine = (images || []).filter((i) => i.connector === connector);
  return (
    <>
      <SetRow
        name="Images"
        end={
          <>
            {mine.length ? null : "None yet"}
            <button className="btn btn--sm" type="button" onClick={() => setConnUi({ making: "image" })}>
              New image
            </button>
          </>
        }
      />
      {mine.map((i) => (
        <SetRow key={i.id} name={i.name} href={`#/images/${enc(i.id)}`} end={stateOf(i, (machines || []).filter((m) => m.cloud?.image === i.id).length)} />
      ))}
    </>
  );
}

export function NewImage({ connector, ...step }: ModalStep & { connector: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useFocusFirst();
  return (
    <ModalForm
      mark={<ConnectorBrand kind="boat" cat="cloud" size="sm" />}
      title="New image"
      {...step}
      formRef={ref}
      onSubmit={async (e) => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name") || "").trim();
        if (!name || busy) return;
        setBusy(true);
        setErr("");
        const r = await post<{ image: ImageView }>("/api/images", { name, connector, def: {} });
        setBusy(false);
        if (!r.ok) return setErr(r.data.error || "Couldn't make the image.");
        step.onClose();
        go(`#/images/${enc(r.data.image.id)}`);
      }}
      acts={
        <button className="btn btn--dark" type="submit" disabled={busy}>
          {busy ? "Creating…" : "Create"}
        </button>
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
