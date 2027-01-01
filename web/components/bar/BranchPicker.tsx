import { Icon } from "../Icon.tsx";
import { MenuPick, type MenuPickProps, type MenuRow } from "../MenuPick.tsx";
import type { LaunchItem } from "./compose-state.ts";

type Choice = Pick<LaunchItem, "value" | "text" | "tree"> & Partial<Pick<LaunchItem, "face" | "title">>;
type Options = { items: Choice[]; pick: Choice; wip?: Choice[]; rest?: Choice[] };
type Props = Pick<MenuPickProps, "id" | "onPick" | "onOpen" | "keepFocus" | "holdsFocus">;

// The caller owns the selection. A step can only pick the shared folder or
// the run's checkout. The post box can also offer named branches.
export function BranchPicker({ options, ...menu }: Props & { options: Options }) {
  const { items, pick, wip = [], rest = [] } = options;
  const icon = (i: Choice) => <Icon name={i.tree ? "worktree" : "branch"} />;
  const rows = (list: Choice[]): MenuRow[] => list.map((i) => ({
    value: i.value, text: i.text, face: icon(i), title: i.title, on: i.value === pick.value,
  }));
  const group = (label: string, list: Choice[]) => list.length ? [{ divider: label }, ...rows(list)] : [];
  return <MenuPick {...menu} label="Branch" title={pick.title} set={pick.value !== ""}
    face={<>{!pick.face && icon(pick)}<span className="opt-v">{pick.face || pick.text}</span></>}
    rows={[...rows(items), ...group("In progress", wip), ...group(wip.length ? "Other existing branches" : "Existing branches", rest)]} />;
}
