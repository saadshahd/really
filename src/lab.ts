import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { addCosts } from "./answer.ts";
import type { Spent } from "./answer.ts";
import { ReallyError } from "./errors.ts";
import { parseLines } from "./jsonl.ts";
import type { Model } from "./model.ts";
import { open } from "./open.ts";
import type { Source } from "./open.ts";

/**
 * A lab pattern: how to run one case on a model, the case set, and how to
 * judge one result. Cases live in `<casesDir>/<cases>.jsonl`, one
 * { id, input, expected } per line.
 */
/*
 * Methods, not function fields: a list of patterns with different result and
 * expected types reads as LabPattern, since TypeScript checks method
 * parameters both ways.
 */
export interface LabPattern<R extends Spent = Spent, E = unknown> {
  readonly name: string;
  readonly cases: string;
  /** Provider ids. One row each, unless `combine` joins them into one model. */
  readonly models: ReadonlyArray<string>;
  readonly combine?: ((models: ReadonlyArray<Model>) => Model) | undefined;
  run(model: Model, input: unknown): Promise<R>;
  correct(result: R, expected: E): boolean;
}

export interface LabRow {
  readonly pattern: string;
  readonly cases: string;
  readonly model: string;
  readonly n: number;
  /** Share of cases judged correct; a failed case counts as wrong. */
  readonly accuracy: number;
  readonly p50Ms: number;
  /** Total over all cases; undefined when any cost is unknown or a case failed. */
  readonly costUsd: number | undefined;
  readonly failed: number;
  /** First failure, kept so a row with failures says why. */
  readonly firstError?: string | undefined;
}

/** One case line; the pattern's run and correct read input and expected. */
const Case = Schema.Struct({
  id: Schema.String,
  input: Schema.Unknown,
  expected: Schema.Unknown,
});

/** The cases in `path`; a line it cannot read throws InvalidRecord. */
const readCases = (path: string) =>
  parseLines(readFileSync(path, "utf8"), Case, path);

/** Rows of cells as text, each column padded to its widest cell. */
export const aligned = (
  table: ReadonlyArray<ReadonlyArray<string>>,
): string => {
  const widths = table[0].map((_, col) =>
    Math.max(...table.map((line) => line[col].length)),
  );
  return table
    .map((line) =>
      line
        .map((cell, col) => cell.padEnd(widths[col]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
};

export const median = (values: ReadonlyArray<number>) => {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Run `f` over `items` with at most `limit` in flight; each settles on its own. */
const settleAll = async <A, B>(
  items: ReadonlyArray<A>,
  limit: number,
  f: (item: A) => Promise<B>,
) => {
  const results = Array.from<PromiseSettledResult<B>>({
    length: items.length,
  });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await f(items[i]).then(
        (value) => ({ status: "fulfilled", value }) as const,
        (error: unknown) => ({ status: "rejected", reason: error }) as const,
      );
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
};

export interface LabOptions {
  readonly patterns: ReadonlyArray<LabPattern>;
  readonly casesDir: string;
  readonly fixturesDir: string;
  readonly mode: "replay" | "record";
  readonly concurrency?: number | undefined;
  /** Wraps each live model in record mode; the lab's spend cap goes here. */
  readonly guard?: ((live: Model) => Model) | undefined;
  /** Run only rows whose models are all in this list. */
  readonly only?: ReadonlyArray<string> | undefined;
}

/** One row's results, case by case: what `labRun` counts and `calibrate` fits on. */
export interface LabResults<R extends Spent = Spent, E = unknown> {
  readonly pattern: LabPattern<R, E>;
  readonly model: string;
  readonly n: number;
  readonly done: ReadonlyArray<{
    readonly id: string;
    readonly result: R;
    readonly expected: E;
  }>;
  readonly failures: ReadonlyArray<unknown>;
}

export const labResults = async (
  options: LabOptions,
): Promise<ReadonlyArray<LabResults>> => {
  const source: Source = { from: options.mode, dir: options.fixturesDir };
  const runs: Array<LabResults> = [];
  for (const pattern of options.patterns) {
    const path = join(options.casesDir, pattern.cases + ".jsonl");
    if (!existsSync(path)) {
      throw new ReallyError(
        "InvalidInput",
        `${pattern.name}: no case set at ${path}`,
      );
    }
    const cases = readCases(path);
    const ids = pattern.models.filter(
      (id) => options.only === undefined || options.only.includes(id),
    );
    if (
      ids.length === 0 ||
      (pattern.combine !== undefined && ids.length < pattern.models.length)
    ) {
      continue;
    }
    const models = ids.map((id) => open(id, source, {}, options.guard));
    const lineups =
      pattern.combine === undefined ? models : [pattern.combine(models)];
    for (const model of lineups) {
      const settled = await settleAll(cases, options.concurrency ?? 8, (c) =>
        pattern.run(model, c.input),
      );
      runs.push({
        pattern,
        model: model.id,
        n: cases.length,
        done: settled.flatMap((result, i) =>
          result.status === "fulfilled"
            ? [
                {
                  id: cases[i].id,
                  result: result.value,
                  expected: cases[i].expected,
                },
              ]
            : [],
        ),
        failures: settled.flatMap((result): ReadonlyArray<unknown> =>
          result.status === "rejected" ? [result.reason] : [],
        ),
      });
    }
  }
  return runs;
};

export const labRun = async (
  options: LabOptions,
): Promise<ReadonlyArray<LabRow>> =>
  (await labResults(options)).map(
    ({ pattern, model, n, done, failures }): LabRow => ({
      pattern: pattern.name,
      cases: pattern.cases,
      model,
      n,
      accuracy:
        done.filter(({ result, expected }) => pattern.correct(result, expected))
          .length / n,
      p50Ms: median(done.map(({ result }) => result.latencyMs)),
      costUsd:
        failures.length > 0
          ? undefined
          : addCosts(done.map(({ result }) => result.costUsd)),
      failed: failures.length,
      firstError:
        failures.length === 0
          ? undefined
          : failures[0] instanceof Error
            ? failures[0].message
            : String(failures[0]),
    }),
  );

/** Rows as aligned text, one line per pattern, case set and model. */
export const formatRows = (rows: ReadonlyArray<LabRow>): string => {
  const table = [
    ["pattern", "cases", "model", "n", "acc", "p50ms", "cost$", "failed"],
    ...rows.map((row) => [
      row.pattern,
      row.cases,
      row.model,
      String(row.n),
      row.accuracy.toFixed(3),
      String(Math.round(row.p50Ms)),
      row.costUsd === undefined ? "?" : row.costUsd.toFixed(6),
      String(row.failed),
    ]),
  ];
  const notes = rows
    .filter((row) => row.firstError !== undefined)
    .map((row) => `${row.pattern}/${row.model}: ${row.firstError}`);
  return [aligned(table), ...notes].join("\n");
};
