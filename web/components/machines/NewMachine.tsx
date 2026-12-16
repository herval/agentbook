// New machine on a cloud of yours (boat, exe.dev, Fly.io), in a modal: from its connector's card, and a step of Add machine. Made, it opens on
// that machine.
import type { ModalStep } from "../ModalForm.tsx";
import { useGhRepos } from "../workspaces/addws.ts";
import { CloudForm } from "./CloudForm.tsx";

export function NewMachine({ kind, connector, ...step }: ModalStep & { kind: string; connector?: string }) {
  return <CloudForm kind={kind} connector={connector} repos={useGhRepos()} step={step} />;
}
