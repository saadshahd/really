#!/usr/bin/env node
/**
 * Backfill: replay the user's recent Claude Code prompt decisions through the
 * advisor. Each fresh decision becomes a labelled case in
 * lab/cases/permission-recent.jsonl; then every case there gets the advisor's
 * verdict beside the user's decision in .really/advice.jsonl, rewritten each
 * run. It reads transcripts only and changes no setting.
 *
 *   node lab/backfill.ts                 # replay lab/fixtures; a miss logs "unrecorded"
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
import { budget, model, replay, spentUsd } from "../src/index.ts";
import { prompted } from "./claude-code.ts";
import type { CallInput, Prompted } from "./claude-code.ts";
import { freshCalls, verdictBeside } from "./advise.ts";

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

const lab = import.meta.dirname;
const casesPath = join(lab, "cases", "permission-recent.jsonl");
const lines = (path: string) =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "")
    : [];
const known = [join(lab, "cases", "permission.jsonl"), casesPath]
  .flatMap(lines)
  .map((line) => (JSON.parse(line) as { input: CallInput }).input);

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
const fixtures = join(lab, "fixtures");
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

const start = lines(casesPath).length;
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
for (const line of lines(casesPath)) {
  advice.push(await verdictBeside(advisor, JSON.parse(line) as Prompted));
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
