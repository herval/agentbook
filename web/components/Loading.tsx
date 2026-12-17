// A short game of catch. Both beaks meet the envelope at the same height in every edition.
import type { ThemeId } from "../../plugin/shared/themes.ts";
import { useApp } from "../lib/store.ts";
import { currentTheme } from "../lib/theme.ts";
import "../themes/loading.css";

// Cutout and Getaway are three birds in a coat. The middle one handles the mail.
function TrenchCoat({ getaway }: { getaway: boolean }) {
  return (
    <>
      <path d="M29 41l11-5c6-14 23-10 23 7l-11 9-14-9Z" fill="var(--feathers)" />
      {getaway && <path d="M29 41l10-5v7Z" fill="var(--bill)" />}
      <circle cx="45" cy="37" r="2.3" stroke="none" />
      <g className="loading-hat">
        <path d="M33 24l36 6" strokeWidth="5" />
        <path d="M39 24l7-10 17 3 1 12Z" />
        {getaway && <path d="M42 21l20 4" stroke="var(--ab-badge)" />}
      </g>
      <path d="M25 42l27 8 24-12-5 19 9 44H18l11-44Z" fill="var(--coat)" strokeLinejoin="miter" />
      {getaway && <path d="M32 46l16 12 15-12M47 59l-5 39M24 74l51 7M24 79l52 7" fill="none" />}
      <path d="M46 75c-3-18 17-26 26-13l10 5Z" fill="var(--feathers)" />
      {getaway && <path d="M71 62l11 5-11 2Z" fill="var(--bill)" />}
      <circle className="loading-eye" cx="65" cy="63" r="2.4" stroke="none" />
      <path d="M14 86l10-5c6-12 21-8 23 3L28 95l-2-6Z" fill="var(--feathers)" />
      {getaway && <path d="M14 86l10-5v7Z" fill="var(--bill)" />}
      <circle cx="30" cy="82" r="2.3" stroke="none" />
    </>
  );
}

function Sender({ theme }: { theme: ThemeId }) {
  if (theme === "cutout" || theme === "getaway") return <TrenchCoat getaway={theme === "getaway"} />;
  if (theme === "slip")
    return (
      <>
        <path d="M13 55Q27 67 34 51C46 28 73 38 73 66S56 104 39 100Q12 95 13 55Z" stroke="light-dark(currentColor, var(--ab-badge))" />
        <circle cx="55" cy="58" r="10" fill="var(--paper)" stroke="none" />
        <circle className="loading-eye" cx="59" cy="59" r="3.8" stroke="none" />
        <rect x="63" y="62" width="18" height="12" rx="4" fill="var(--bill)" stroke="none" />
        <path d="M71 68h10" />
        <path d="M70 69h8q8 0 8 17t7 13q-17 7-17-13t-6-17Z" fill="var(--paper)" strokeWidth="1.5" />
        <path d="M79 77h4m-3 5h3" strokeWidth="1.5" />
        <path d="M79 89l2 2 2-4" stroke="#208048" strokeWidth="1.5" fill="none" />
      </>
    );
  const wing = {
    courier: "M23 78l14 11 17-14",
    longhand: "M23 85C27 89 42 79 43 70S36 66 33 72C29 79 28 91 36 91S48 81 46 78C43 76 36 85 42 86Q47 87 53 83",
    original: "M50 82q-19 15-25-5 10 3 19-2",
  };
  return (
    <>
      <path d="M69 62l13 5-13 5Z" fill="var(--bill)" />
      <path d="M13 66q13 11 23-4c0-26 38-28 37 3l-1 10c-1 33-58 42-59-9Z" fill="var(--feathers)" />
      <circle className="loading-eye" cx="61" cy="58" r="3" stroke="none" />
      <path className="loading-wing" d={wing[theme]} fill="none" strokeWidth="3" />
    </>
  );
}

function Chick() {
  return (
    <>
      <path d="M188 63l-14 4 14 6Z" fill="var(--bill)" />
      <path d="M185 71c-4-27 31-35 39-9 2 10 11 13 18 8q-1 33-33 32c-21 0-30-15-24-31Z" fill="var(--paper)" />
      <circle className="loading-eye" cx="195" cy="63" r="2.8" stroke="none" />
      <ellipse cx="201" cy="71" rx="4" ry="2.5" fill="#ff9282" stroke="none" />
      <path className="loading-wing" d="M207 81q7-8 22-3-5 15-19 12" fill="var(--paper)" />
      <g className="loading-hat">
        <path d="M187 51c2-17 35-21 39-3l-4 10Z" fill="var(--cap)" />
        <path d="M182 49l40 7-1 4-42-7q-5-5 3-4Z" />
        <circle cx="205" cy="44" r="2.6" stroke="none" />
      </g>
    </>
  );
}

export function Loading() {
  const theme = useApp(currentTheme);
  return (
    <div className="loading-scene" role="status">
      <svg aria-hidden="true" viewBox="0 0 256 120" fill="currentColor" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <g fill="var(--ink)" opacity=".1" stroke="none">
          <ellipse cx="48" cy="110" rx="37" ry="3.5" />
          <ellipse cx="209" cy="110" rx="31" ry="3.5" />
        </g>
        <path d="M94 68Q128-12 162 68" fill="none" stroke="var(--ink)" strokeDasharray="2 6" strokeWidth="2" opacity=".3" />
        <path d="M37 92v17h-7m29-17v17h7m133-17v17h-7m26-17v17h-7" fill="none" stroke="var(--ink)" strokeWidth="4" />
        <g className="loading-sender"><Sender theme={theme} /></g>
        <g className="loading-receiver"><Chick /></g>
        <g className="loading-pass">
          <g className="loading-mail">
            <rect x="113" y="17" width="30" height="22" rx="3" fill="var(--sun)" />
            <path d="M114 19l14 10 14-10" fill="none" />
            <path d="M128 34c-13-8-4-13 0-8 4-5 13 0 0 8Z" stroke="none" fill="#e94838" />
          </g>
        </g>
      </svg>
      Loading…
    </div>
  );
}
