import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Schema } from "effect";
import { ReallyError } from "./errors.ts";
import { parseLines } from "./jsonl.ts";
import { makeModel } from "./model.ts";
import type { Model } from "./model.ts";

/** One ledger line: when a call ran, on which model, and what it cost. */
const LedgerRow = Schema.Struct({
  at: Schema.String,
  model: Schema.String,
  costUsd: Schema.Finite,
});

/**
 * Total spent so far: the sum of every line in the ledger. A line it cannot
 * read throws InvalidRecord, so budget() calls nothing past it.
 */
export const spentUsd = (ledger: string): number =>
  existsSync(ledger)
    ? parseLines(readFileSync(ledger, "utf8"), LedgerRow, ledger).reduce(
        (sum, row) => sum + row.costUsd,
        0,
      )
    : 0;

/**
 * Stop a model at a spend cap that holds across runs. Each call appends its
 * cost to `ledger` (JSONL; lines are never edited). A call starts only while
 * the total is under `capUsd`; calls already in flight can pass it by their
 * own cost. A call that reports no cost, with no row in prices.ts, closes the
 * budget: an unpriced call could break the cap.
 */
export const budget = (
  model: Model,
  capUsd: number,
  ledger = ".really/spend.jsonl",
): Model =>
  makeModel(model.id, async (decision, input) => {
    const spent = spentUsd(ledger);
    if (spent >= capUsd) {
      throw new ReallyError(
        "SpendCap",
        `spent $${spent.toFixed(4)} of $${capUsd}; ${model.id} not called`,
      );
    }
    const answer = await model(decision, input);
    mkdirSync(dirname(ledger), { recursive: true });
    const costUsd = answer.costUsd ?? capUsd - spent;
    appendFileSync(
      ledger,
      JSON.stringify({
        at: new Date().toISOString(),
        model: model.id,
        costUsd,
      } satisfies typeof LedgerRow.Type) + "\n",
    );
    if (answer.costUsd === undefined) {
      throw new ReallyError(
        "SpendCap",
        `${model.id} reported no cost and has no row in prices.ts; budget closed`,
      );
    }
    return answer;
  });
