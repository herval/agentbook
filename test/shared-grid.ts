#!/usr/bin/env node
// The record and files of a shared grid, including a withdrawal between pieces of one saved widget.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sha256 } from "../plugin/shared/hash.ts";
import { PIECE_BYTES } from "../plugin/shared/contacts-connection/wire.ts";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-shared-grid-")));
process.env.AGENTBOOK_HOME = home;
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_FILES", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_SECRET_KEY"]) delete process.env[k];
const { pageRecord, fileOfPage } = await import("../server/publish.ts");
const { askFor, sweep, takePiece, theirFiles, waitFor } = await import("../server/their-files.ts");

try {
  const widgets = Array.from({ length: 60 }, (_, i) => ({
    id: `w${i}`, type: "doc", width: "quarter", stack: `column-${i % 4}`, title: "表".repeat(120),
    data: { text: `Section ${i}: ${"水".repeat(i === 0 ? 80000 : 1000)}` },
  }));
  const page = { id: "quarter", title: "Quarterly results", about: "表".repeat(2000), widgets };
  const record = pageRecord(page, () => null, "view");
  const rows = record.body.widgets as { id: string; data?: { text: string }; dataFile?: { sha: string; size: number } }[];
  assert.ok(Buffer.byteLength(JSON.stringify(record)) <= 150000);
  assert.deepEqual(rows.map((w) => w.id), widgets.map((w) => w.id));
  for (const [i, w] of rows.entries()) {
    if (w.dataFile) {
      const bytes = fileOfPage(page, w.dataFile.sha, record);
      assert.ok(Buffer.isBuffer(bytes));
      assert.equal(bytes.length, w.dataFile.size);
      assert.equal(sha256(bytes), w.dataFile.sha);
      assert.deepEqual(JSON.parse(bytes.toString()), widgets[i].data);
    } else assert.deepEqual(w.data, widgets[i].data);
  }
  console.log("PASS  the full UTF-8 record fits, including titles, stack names and file references");

  const { sha, size } = rows[0].dataFile!;
  const bytes = Buffer.from(JSON.stringify(widgets[0].data));
  const piece = (at: number) => ({ sha, size, at, data: bytes.subarray(at, at + PIECE_BYTES).toString("base64") });
  const owner = "alice";
  assert.equal(askFor(owner, sha, size, () => true), false);
  assert.equal(takePiece(owner, piece(0)), "kept");
  const waiting = waitFor(owner, sha, 5000);
  const replacement = { ...page, widgets: [{ ...widgets[0], data: { text: "Updated" } }] };
  assert.equal(fileOfPage(replacement, sha, pageRecord(replacement, () => null)), null);
  sweep(new Set());
  assert.equal(await waiting, false);
  assert.equal(takePiece(owner, piece(PIECE_BYTES)), "unasked");
  assert.equal(theirFiles.has(sha), false);
  console.log("PASS  replacing a widget during transfer wakes readers and discards late pieces");
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
