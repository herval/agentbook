// What a task is booked for: its day and who it's for, as its rows, its card and its page say them, and the chip that picks
// the day in the boxes a task is written in (picks.tsx), from the browser's own calendar.
import { useEffect, useRef } from "react";
import { dayShort, daysTo, dayWords, isDay } from "../../../plugin/shared/days.ts";
import { agentName, threadName } from "../../lib/agents.ts";
import { useApp } from "../../lib/store.ts";
import type { TaskRow } from "../../lib/types.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { sentOn } from "./tasks.ts";

// Its day, until it's done: red once that's past. `chip`: as one, beside a row's others.
export function DayTag({ t, chip = false }: { t: Pick<TaskRow, "day" | "done">; chip?: boolean }) {
  if (!t.day || t.done) return null;
  const n = daysTo(t.day);
  return (
    <time className={`task-day${chip ? " chip" : ""}${n < 0 ? " is-late" : n ? "" : " is-today"}`} dateTime={t.day} title={dayWords(t.day)}>
      <Icon name="calendar" />
      {dayShort(t.day)}
    </time>
  );
}

// Who it's for: an agent, or a person ("You").
export function ForWho({ t }: { t: Pick<TaskRow, "agent" | "for"> }) {
  const me = useApp((s) => s.me?.username);
  if (t.for)
    return (
      <span className="chip chip--who">
        <PersonAvatar who={t.for} size="av--xs" />
        {t.for === me ? "You" : `@${t.for}`}
      </span>
    );
  return t.agent ? (
    <span className="chip chip--who">
      <Avatar agent={t.agent} size="av--xs" />
      {agentName(t.agent)}
    </span>
  ) : null;
}
// The same in a line of small print, until a thread is on it or it's done: an agent by its name alone, since the face
// beside that would be the lead's.
export const saysFor = (t: TaskRow) => !!(t.agent || t.for) && !t.done && !sentOn(t);
export function ForSmall({ t }: { t: TaskRow }) {
  const me = useApp((s) => s.me?.username);
  if (!saysFor(t)) return null;
  if (!t.for) return <span className="task-for-who" title={agentName(t.agent)}>{`for ${threadName({ agent: t.agent })}`}</span>;
  if (t.for === me) return <span className="task-for-who">for you</span>;
  return (
    <span className="task-for-who">
      for <PersonAvatar who={t.for} size="av--xs" />
      {`@${t.for}`}
    </span>
  );
}

// The chip that picks its day, and takes that off again. The browser's date box lies over the chip, unseen: a press anywhere
// on that opens its calendar, and the keyboard types a day.
export function DayChip({ day, onPick }: { day: string; onPick: (day: string) => void }) {
  const box = useRef<HTMLInputElement>(null);
  // Not a controlled one: a year typed is a wrong year until its last digit, and putting the box back then loses the rest.
  useEffect(() => {
    if (box.current && box.current.value !== day) box.current.value = day;
  }, [day]);
  return (
    <span className={`opt opt--day${day ? " is-set" : ""}`}>
      <Icon name="calendar" />
      <span className="opt-v">{day ? dayShort(day) : "Date"}</span>
      <input
        ref={box}
        type="date"
        aria-label="Date"
        title={day ? dayWords(day) : undefined}
        defaultValue={day}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch {} // one with no such call opens by itself
        }}
        onChange={(e) => (!e.target.value || isDay(e.target.value)) && onPick(e.target.value)}
      />
      {day ? (
        <button className="opt-x" type="button" aria-label="Remove date" title="Remove date" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick("")}>
          <Icon name="x" />
        </button>
      ) : null}
    </span>
  );
}
