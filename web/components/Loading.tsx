import "../themes/loading.css";

export function Loading() {
  return (
    <div className="loading-scene" role="status">
      <svg aria-hidden="true" viewBox="0 0 116 48" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
        <path pathLength="100" d="M5 30C20 31 45 15 43 7S14 40 28 38 60 4 61 12 39 48 54 41 82 14 81 21 69 41 83 34Q98 26 111 26" />
      </svg>
      <span>Loading…</span>
    </div>
  );
}
