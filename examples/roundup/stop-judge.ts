#!/usr/bin/env node
/**
 * A prototype of roundup's stop judge on a decision model: does a stopped
 * Agent's last message ask the user something? roundup now runs
 * `claude -p --model haiku` for each stop its rules cannot read, bounded at
 * 20 s. Reads the message on stdin and prints the answer roundup's decide
 * seam takes: `{"asks":true|false,"confidence":p}`, or
 * `{"error":...}` when p falls between roundup's 0.2 and 0.8 bars.
 *
 *   printf 'Tests pass. Should I open the PR?' | node examples/roundup/stop-judge.ts
 *
 * It replays lab/local/fixtures and spends nothing. --record asks typesafe/jev-latest
 * live and records the answer, within the $5 total of --ledger.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { budget } from "../../lab/budget.ts";
import { local } from "../../lab/local.ts";
import { gate, model, replay } from "../../src/index.ts";
import { stopAsks, stopBands, stopText } from "../../lab/roundup.ts";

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

try {
  const gated = await gate(
    scorer,
    stopText(readFileSync(0, "utf8")),
    stopAsks,
    stopBands,
  );
  const p = gated.why.score;
  console.log(
    JSON.stringify(
      gated.outcome === "unsure"
        ? { error: `confidence ${String(p)} is between 0.2 and 0.8` }
        : {
            asks: gated.outcome === "asks",
            confidence: p,
            latencyMs: gated.latencyMs,
          },
    ),
  );
} catch (error) {
  console.log(JSON.stringify({ error: String(error) }));
}
