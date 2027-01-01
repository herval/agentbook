// Machine-to-home exchange for a Code visit. Logs, raw connector responses and
// module source never go in a result. A retry sends the same message.
export type CodeAttempt = {
  rid: string; id: string; v: number; step: string; visit: number; version: number;
};

export type CodeInput = {
  base: string;
  memo: Record<string, unknown>;
  widgets?: Record<string, unknown>;
  last?: { at: string; ok: boolean };
  event?: Record<string, unknown>;
};

export type CodeResult = {
  base: string;
  memo: Record<string, unknown>;
  summary: string;
  notable?: string;
  output?: unknown;
  widgets?: unknown[];
};

export type Choice = { connector: string; model: string; yes: boolean; usd: number };
export type Exchange = CodeAttempt & { result?: CodeResult; decide?: { input: unknown } };
export type Received = { error?: string; status?: number; data?: CodeInput; digest?: string; version?: number; decision?: Choice };
export type Contact = (body: Exchange) => Promise<Received>;
// Checked after the local permission prompt, immediately before replacing a
// decision. A lost reply never authorizes a start.
export type Admission = {
  rid: string; id: string; v: number; generation: number; digest: string;
  cause: "watch" | "manual" | "schedule"; at?: string; source?: string;
};
export type Delivery = { body: Exchange; log?: string };
// Only the two fingerprints go through the signed retry. The candidate
// itself always comes from the original private outbox.
export type Resolution = { base: string; digest: string };
export type SavedReview = Pick<CodeResult, "summary" | "output" | "widgets"> & {
  version: number;
  conflict?: {
    now: Pick<CodeInput, "widgets" | "memo">;
    memo: CodeResult["memo"];
    resolution: Resolution;
  };
};
