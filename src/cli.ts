#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Option, Schema } from "effect";
import { decide } from "./decide.ts";
import type { Decision } from "./decision.ts";
import { ReallyError } from "./errors.ts";
import { calibrate, formatCalibration, suspectLabels } from "./calibrate.ts";
import type { Calibration } from "./calibrate.ts";
import { formatRows, labResults, labRun } from "./lab.ts";
import type { LabPattern } from "./lab.ts";
import type { Model } from "./model.ts";
import type { Json, Odds, Unanswered } from "./question.ts";
import type { Answer, Spent } from "./answer.ts";
import { open } from "./open.ts";
import { formatValue, parseCalls, parseLog, value } from "./value.ts";
import type { Source } from "./open.ts";

const usage = `really: declare decisions in code, run them on decision models

  really decide <file.ts> <input.json|-> --model <id> [--fixtures dir] [--record] [--json]
  really lab run [pattern...] [--cases set] [--model id,id] [--lab lab/index.ts] [--record]
  really lab fit [pattern...] [--cases set] [--model id,id] [--accuracy 0.9,0.95,1]
  really value --log <decide.log> --calls <calls.jsonl>
  really skills list
  really skills get <name>

<file.ts> default-exports a Decision, or (model, input) => Promise<result>.
Models: typesafe/jev-latest, cloudflare/clef, cloudflare/clef-flash, openrouter/<model>, openai/<model>, clm/<model>.
--fixtures replays recorded answers and spends nothing. Without it the call is live.
--record calls live and records.
lab run --record wraps each live model in the lab's guard export, its spend cap.
Live keys load from --keys, REALLY_KEYS or ~/.config/really/keys.env.
value joins each line of roundup's decide.log to its own row of the add-on's calls.jsonl: per point,
how often the provider agreed with what happened, against the base rate, plus latency and cost.
It reads files only and calls no provider.
lab reads each case set and its recordings from <lab>/cases and <lab>/fixtures,
else <lab>/local/cases and <lab>/local/fixtures; it skips a set in neither.`;

const skillsDir = join(import.meta.dirname, "..", "skills");

const jsonOf = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const fail = (message: string): never => {
  throw new ReallyError("InvalidInput", message);
};

const loadKeys = (path: string | undefined) => {
  const file =
    path ??
    process.env.REALLY_KEYS ??
    join(homedir(), ".config", "really", "keys.env");
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
};

const brief = (odds: Odds | Unanswered): string =>
  "unanswered" in odds
    ? `?${odds.unanswered}`
    : "probability" in odds
      ? odds.probability.toFixed(3)
      : "label" in odds
        ? `${odds.label}(${Math.max(...Object.values(odds.probabilities)).toFixed(2)})`
        : JSON.stringify(odds);

/** The fields the CLI prints from a result: an Answer, a Gated or a Picked. */
interface Shown extends Partial<Spent> {
  readonly outcome?: string;
  readonly option?: string;
  readonly why?: { readonly score: number };
  readonly odds?: Answer["odds"] | number;
}

/** One line: the outcome or the odds, then latency and cost. */
const line = (result: Shown): string => {
  const head =
    result.outcome !== undefined
      ? `${result.outcome} ${Number(result.why?.score ?? result.odds).toFixed(3)}`
      : result.option !== undefined
        ? `${result.option} ${Number(result.why?.score).toFixed(3)}`
        : typeof result.odds === "object"
          ? Object.entries(result.odds)
              .map(([key, odds]) => `${key}=${brief(odds)}`)
              .join(" ")
          : JSON.stringify(result);
  const cost =
    result.costUsd === undefined ? "$?" : `$${result.costUsd.toFixed(6)}`;
  return [head, `${Math.round(result.latencyMs ?? 0)}ms`, cost].join("  ");
};

/** The export `name` of the module at `path`; fails when it has none. */
/** The export `name` of the module at `path`, as the type the caller names. */
const load = async <T>(path: string, name: string): Promise<T> => {
  const module: unknown = await import(pathToFileURL(resolve(path)).href);
  const value: unknown =
    typeof module === "object" && module !== null
      ? new Map(Object.entries(module)).get(name)
      : undefined;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a module the user names has no static type; its export is taken on trust.
  return (value ?? fail(`${path} has no export "${name}"`)) as T;
};

const sourceOf = (fixtures: string | undefined, record: boolean): Source =>
  record
    ? {
        from: "record",
        dir: fixtures ?? fail("--record needs --fixtures <dir>"),
      }
    : fixtures === undefined
      ? { from: "live" }
      : { from: "replay", dir: fixtures };

const main = async (argv: ReadonlyArray<string>): Promise<string> => {
  /* value takes its own flags, so it parses apart. */
  if (argv[0] === "value") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        log: { type: "string" },
        calls: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (values.help) {
      return usage;
    }
    const log = values.log ?? fail("value needs --log <decide.log>");
    const calls = values.calls ?? fail("value needs --calls <calls.jsonl>");
    return formatValue(
      value(
        parseLog(readFileSync(log, "utf8"), log),
        parseCalls(readFileSync(calls, "utf8"), calls),
      ),
    );
  }
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      model: { type: "string" },
      fixtures: { type: "string" },
      record: { type: "boolean", default: false },
      keys: { type: "string" },
      json: { type: "boolean", default: false },
      cases: { type: "string" },
      lab: { type: "string", default: "lab/index.ts" },
      export: { type: "string", default: "default" },
      accuracy: { type: "string", default: "0.9,0.95,1" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || command === undefined || command === "help") {
    return usage;
  }
  switch (command) {
    case "decide": {
      const [filePath, inputPath] = rest;
      if (filePath === undefined || inputPath === undefined) {
        fail("decide needs <file.ts> <input.json|->");
      }
      const id =
        values.model ??
        fail(
          "decide needs --model <id>, such as --model cloudflare/clef-flash",
        );
      const source = sourceOf(values.fixtures, values.record);
      if (source.from !== "replay") {
        loadKeys(values.keys);
      }
      const target = await load<
        Decision | ((model: Model, input: Json) => Promise<Shown>)
      >(filePath, values.export);
      const input = Option.getOrElse(
        jsonOf(readFileSync(inputPath === "-" ? 0 : inputPath, "utf8")),
        () => fail(`${inputPath} holds no JSON`),
      );
      const chosen = open(id, source);
      const result =
        typeof target === "function"
          ? await target(chosen, input)
          : await decide(chosen, target, input);
      return values.json ? JSON.stringify(result) : line(result);
    }
    case "lab": {
      const [sub, ...names] = rest;
      if (sub !== "run" && sub !== "fit") {
        fail("lab has two commands: run, fit");
      }
      const labPath = resolve(values.lab);
      const all = await load<ReadonlyArray<LabPattern>>(labPath, "patterns");
      const patterns = all.filter(
        (p) =>
          (names.length === 0 || names.includes(p.name)) &&
          (values.cases === undefined || p.cases === values.cases),
      );
      if (patterns.length === 0) {
        fail(`no pattern matches; have: ${all.map((p) => p.name).join(", ")}`);
      }
      const guard = values.record
        ? await load<(live: Model) => Model>(labPath, "guard")
        : undefined;
      if (values.record) {
        loadKeys(values.keys);
      }
      const root = dirname(labPath);
      /* Case sets drawn from the user's transcripts sit in <lab>/local, which git ignores. */
      const homes = [root, join(root, "local")];
      const homeOf = (pattern: LabPattern) =>
        homes.find((home) =>
          existsSync(join(home, "cases", pattern.cases + ".jsonl")),
        );
      const absent = patterns.filter((p) => homeOf(p) === undefined);
      if (absent.length === patterns.length) {
        fail(`no case set for: ${absent.map((p) => p.cases).join(", ")}`);
      }
      if (absent.length > 0) {
        console.error(
          `skipped, no case set: ${absent.map((p) => `${p.name} (${p.cases})`).join(", ")}`,
        );
      }
      const optionsIn = homes.flatMap((home) => {
        const here = patterns.filter((p) => homeOf(p) === home);
        return here.length === 0
          ? []
          : [
              {
                patterns: here,
                casesDir: join(home, "cases"),
                fixturesDir: values.fixtures ?? join(home, "fixtures"),
                mode: values.record ? ("record" as const) : ("replay" as const),
                only: values.model?.split(","),
                guard,
              },
            ];
      });
      if (sub === "run") {
        const rows = (await Promise.all(optionsIn.map(labRun))).flat();
        return values.json ? JSON.stringify(rows) : formatRows(rows);
      }
      const calibrations = await load<Readonly<Record<string, Calibration>>>(
        labPath,
        "calibrations",
      );
      const runs = (await Promise.all(optionsIn.map(labResults))).flat();
      const rows = calibrate(
        runs,
        calibrations,
        values.accuracy.split(",").map(Number),
      );
      const suspects = suspectLabels(runs, calibrations);
      return values.json
        ? JSON.stringify({ rows, suspects })
        : formatCalibration(rows, suspects);
    }
    case "skills": {
      const [sub, name] = rest;
      if (sub === "list") {
        return readdirSync(skillsDir)
          .filter((entry) => existsSync(join(skillsDir, entry, "SKILL.md")))
          .join("\n");
      }
      if (sub === "get" && name !== undefined) {
        const path = join(skillsDir, name, "SKILL.md");
        if (!existsSync(path)) {
          fail(`no skill "${name}"; run: really skills list`);
        }
        return readFileSync(path, "utf8").replace(/^---[\s\S]*?---\n+/, "");
      }
      return fail("skills list | skills get <name>");
    }
    default:
      return fail(`unknown command "${command}"; run: really help`);
  }
};

main(process.argv.slice(2)).then(
  (output) => console.log(output),
  (error: unknown) => {
    console.error(
      error instanceof ReallyError
        ? `error ${error.code}: ${error.message}`
        : error,
    );
    process.exitCode = 1;
  },
);
