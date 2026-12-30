// The composer's Start, and the menu beside it, which starts the thread as a goal instead (shared/goals.ts): what's picked
// there is what the button starts next, for that one thread. `goal`: whether that's a goal; null where none can be (an
// agent with no /goal, a thread of yours), which leaves the button alone. `pill`: the phone's sheet's, whose box keeps the
// focus.
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";

export function StartButton({ id, busy, goal, onGoal, pill = false }: { id: string; busy: boolean; goal: boolean | null; onGoal: (on: boolean) => void; pill?: boolean }) {
  const name = busy ? "Starting…" : goal ? "Start goal" : "Start thread";
  const word = busy || goal ? name : "Start";
  const main = (
    <button className={`compose-send${pill ? " compose-send--pill" : ""}`} type="submit" data-start="" disabled={busy} aria-label={name} title={name}>
      {pill ? null : <Icon name={goal ? "target" : "arrowUp"} />}
      <span className={pill ? undefined : "q-lbl"}>{word}</span>
      {pill ? <Icon name={goal ? "target" : "arrowUp"} /> : null}
    </button>
  );
  if (goal === null) return main;
  return (
    <span className="start-split">
      {main}
      <MenuPick
        id={`${id}:start`}
        label="More ways to start"
        says="More ways to start"
        btnClass={`compose-send start-more${pill ? " compose-send--pill" : ""}`}
        menuClass="start-menu"
        face={<Icon name="down" />}
        rows={[
          { value: "", text: "Start thread", face: <Icon name="arrowUp" />, on: !goal },
          { value: "goal", text: "Start as a goal", face: <Icon name="target" />, on: goal },
        ]}
        keepFocus={pill}
        onPick={(v) => onGoal(v === "goal")}
      />
    </span>
  );
}
