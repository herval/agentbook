// What the panel shows before a thread: the loading page's pen line, pulled out of a page by a bird. Drawn once, as the
// panel opens; after that, and with reduced motion, the drawing is still.
import { useEffect } from "react";
import type { CSSProperties } from "react";

let drawn = false;
const Line = ({ d, at, t }: { d: string; at: number; t: number }) =>
  <path pathLength="100" d={d} style={{ "--at": at + "s", "--t": t + "s" } as CSSProperties} />;
const Dab = ({ d, at }: { d: string; at: number }) => <path className="dab" d={d} style={{ "--at": at + "s" } as CSSProperties} />;

export function Art() {
  useEffect(() => { drawn = true; }, []);
  return <svg className={"art" + (drawn ? " still" : "")} viewBox="6 14 212 102" aria-hidden="true">
    <Line d="M14 24C44 21 84 22 116 24C119 48 119 80 116 104C82 107 46 106 15 104C12 78 12 48 14 24Z" at={0} t={.5} />
    <Line d="M13 41C46 39 84 40 117 41" at={.45} t={.2} />
    <Dab d="M24 32.5h.1M33 32.3h.1M42 32.2h.1" at={.6} />
    <Line d="M27 74C38 75 58 60 56 53S34 82 45 80 71 50 72 57 55 88 67 82 91 58 90 64 80 82 92 76C104 70 128 84 152 63" at={.65} t={.9} />
    <Line d="M152 63L164 57C166 45 183 42 189 53C193 63 200 74 209 88C200 93 190 95 182 94C168 92 162 80 164 67L152 63" at={1.5} t={.5} />
    <Dab d="M175 56h.1" at={1.9} />
    <Line d="M178 70C183 79 192 82 200 80" at={1.9} t={.2} />
    <Line d="M177 94L172 107" at={2} t={.1} />
    <Line d="M189 94L188 107" at={2.05} t={.1} />
    <Line d="M166 107.5C172 107 180 107 195 107.5" at={2.1} t={.15} />
  </svg>;
}
