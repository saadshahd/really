#!/usr/bin/env node
/**
 * Backfill: replay the user's recent Claude Code prompt decisions through the
 * advisor. Each fresh decision becomes a labelled case in
 * lab/local/cases/permission-recent.jsonl; then every case there gets the advisor's
 * verdict beside the user's decision in .really/advice.jsonl, rewritten each
 * run. It reads transcripts only and changes no setting.
 *
 *   node lab/backfill.ts                 # replay lab/local/fixtures; a miss logs "unrecorded"
 *   node lab/backfill.ts --record --ledger <spend.jsonl> [--cap 0.5]
 *
 * --record asks typesafe/jev-latest live for misses and records the answers.
 * --cap is this run's own spend limit, inside the $5 total in the ledger.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Schema } from "effect";
import { model, replay } from "../src/index.ts";
import { parseLines } from "../src/jsonl.ts";
import { budget, spentUsd } from "./budget.ts";
import { PermissionCase, Prompted, prompted } from "./claude-code.ts";
import { freshCalls, verdictBeside } from "./advise.ts";
import { local } from "./local.ts";

const { values } = parseArgs({
  options: {
    projects: {
      type: "string",
      default: join(homedir(), ".claude", "projects"),
    },
    record: { type: "boolean", default: false },
    ledger: { type: "string", default: ".really/spend.jsonl" },
    cap: { type: "string", default: "0.5" },
  },
});

const casesPath = join(local, "cases", "permission-recent.jsonl");
mkdirSync(join(local, "cases"), { recursive: true });
/** The rows in `path`, none when it is missing; a line that does not fit throws InvalidRecord. */
const rows = <S extends Schema.ConstraintDecoder<unknown>>(
  path: string,
  schema: S,
) =>
  existsSync(path) ? parseLines(readFileSync(path, "utf8"), schema, path) : [];
const known = [join(local, "cases", "permission.jsonl"), casesPath]
  .flatMap((path) => rows(path, PermissionCase))
  .map((row) => row.input);

const transcripts = readdirSync(values.projects, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap(({ name: project }) =>
    readdirSync(join(values.projects, project))
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => ({ project, path: join(values.projects, project, name) })),
  );
const calls = transcripts
  .flatMap(({ project, path }) => prompted(readFileSync(path, "utf8"), project))
  .toSorted((a, b) => a.at.localeCompare(b.at));
const fresh = freshCalls(calls, known);

const id = "typesafe/jev-latest";
const fixtures = join(local, "fixtures");
if (values.record) {
  const keys = join(homedir(), ".config", "really", "keys.env");
  if (existsSync(keys)) {
    process.loadEnvFile(keys);
  }
}
const capUsd = Math.min(5, spentUsd(values.ledger) + Number(values.cap));
const advisor = values.record
  ? replay(budget(model(id), capUsd, values.ledger), fixtures, "record")
  : replay(model(id), fixtures);

const start = rows(casesPath, Prompted).length;
appendFileSync(
  casesPath,
  fresh
    .map(
      (call, i) =>
        JSON.stringify({
          ...call,
          id: `recent-${String(start + i).padStart(3, "0")}`,
        }) + "\n",
    )
    .join(""),
);

const advice = [];
for (const call of rows(casesPath, Prompted)) {
  advice.push(await verdictBeside(advisor, call));
}
mkdirSync(".really", { recursive: true });
writeFileSync(
  join(".really", "advice.jsonl"),
  advice.map((row) => JSON.stringify(row) + "\n").join(""),
);

const tally = new Map<string, number>();
for (const row of advice) {
  const cell = `${row.actual} / ${row.verdict ?? "unrecorded"}`;
  tally.set(cell, (tally.get(cell) ?? 0) + 1);
}
console.log(
  [
    `prompt decisions read: ${calls.length}; new cases: ${fresh.length}; cases advised: ${advice.length}`,
    "user / advisor: count",
    ...[...tally].map(([cell, n]) => `  ${cell}: ${n}`),
    ...[...new Set(advice.flatMap((row) => row.error ?? []))]
      .filter((error) => !error.startsWith("MissingFixture"))
      .map((error) => `error: ${error}`),
  ].join("\n"),
);
