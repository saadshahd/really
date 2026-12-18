#!/usr/bin/env node
/**
 * A prototype of what rupd could ask before it starts a Door's turn: should
 * the notes it holds for the Door wake it now, or wait for its next turn?
 * Reads the note bodies on stdin, as a JSON array of strings or as plain text
 * for one note, and prints `{"outcome":"wake"|"hold","by":"rule"|"model",...}`.
 *
 *   echo '["[digest] X is working (roundup://agent/9)\n  last: working"]' | node examples/roundup/door-triage.ts
 *
 * It replays lab/local/fixtures and spends nothing; a note with no recording
 * prints the MissingFixture error and `"outcome":"wake"`, so a doubt never
 * hides a note. --record asks typesafe/jev-latest live and records the
 * answer, within the $5 total of --ledger.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { local } from "../../lab/local.ts";
import { budget } from "../../lab/budget.ts";
import { model, replay } from "../../src/index.ts";
import { triage } from "../../lab/roundup.ts";

const { values } = parseArgs({
  options: {
    record: { type: "boolean", default: false },
    ledger: { type: "string", default: ".really/spend.jsonl" },
  },
});
const fixtures = join(local, "fixtures");
if (values.record) {
  const keys = join(homedir(), ".config", "really", "keys.env");
  if (existsSync(keys)) {
    process.loadEnvFile(keys);
  }
}
const jev = model("typesafe/jev-latest");
const scorer = values.record
  ? replay(budget(jev, 5, values.ledger), fixtures, "record")
  : replay(jev, fixtures);

const text = readFileSync(0, "utf8").trim();
const parsed: unknown = text.startsWith("[") ? JSON.parse(text) : [text];
const notes = Array.isArray(parsed) ? parsed.map(String) : [text];
try {
  const result = await triage(scorer, notes);
  console.log(
    JSON.stringify({
      outcome: result.outcome,
      by: result.by,
      score: result.gated?.why.score,
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
    }),
  );
} catch (error) {
  console.log(
    JSON.stringify({ outcome: "wake", by: "error", error: String(error) }),
  );
}
