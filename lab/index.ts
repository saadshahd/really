/**
 * The lab: each pattern runs on a case set, per model, from recordings.
 * `really lab run` prints accuracy, median latency and cost for every row;
 * `really lab fit` fits each pattern's bands with `calibrations`.
 */
import type { Calibration } from "../src/calibrate.ts";
import {
  cascade,
  gate,
  type Gated,
  jury,
  type LabPattern,
  pick,
  type Picked,
  rate,
  type Rated,
} from "../src/index.ts";
import {
  askOrDecide,
  formality,
  models,
  style,
  warden,
  wardenWait,
} from "./decisions.ts";

/** Auto-approval is what matters live: right when the gate acts exactly on the commands the user allowed. */
const approvedRight = (result: Gated, expected: string) =>
  (result.outcome === "act") === (expected === "allow");

type Faults = {
  readonly passive: boolean;
  readonly hedge: boolean;
  readonly zombie: boolean;
};
const plainRight = (result: Gated, expected: Faults) =>
  (result.outcome === "plain") ===
  (!expected.passive && !expected.hedge && !expected.zombie);

/** The advisor in lab/advise.ts: wardenWait on Jev. */
const gateWait = (cases: string): LabPattern<Gated, string> => ({
  name: "gate-wait",
  cases,
  models: ["typesafe/jev-latest"],
  run: (model, input) => gate(model, input, wardenWait),
  correct: approvedRight,
});

const wardenGate = (cases: string): Array<LabPattern<Gated, string>> => [
  {
    name: "gate",
    cases,
    models,
    run: (model, input) => gate(model, input, warden),
    correct: approvedRight,
  },
  {
    name: "cascade",
    cases,
    models: ["cloudflare/clef-flash", "typesafe/jev-latest"],
    combine: cascade,
    run: (model, input) => gate(model, input, warden),
    correct: approvedRight,
  },
  {
    name: "jury",
    cases,
    models: ["cloudflare/clef-flash", "cloudflare/clef", "typesafe/jev-latest"],
    combine: jury,
    run: (model, input) => gate(model, input, warden),
    correct: approvedRight,
  },
  gateWait(cases),
];

export const patterns: ReadonlyArray<LabPattern> = [
  ...wardenGate("permission"),
  ...wardenGate("shell-safety"),
  gateWait("permission-recent"),
  {
    name: "pick",
    cases: "ask-or-decide",
    models,
    run: (model, input) =>
      pick(model, input, askOrDecide.question, askOrDecide.options),
    correct: (result: Picked, expected: string) => result.option === expected,
  },
  {
    name: "composite",
    cases: "orwell",
    models,
    run: (model, input) => gate(model, input, style, { fault: 0.5, plain: 0 }),
    correct: plainRight,
  },
  {
    name: "rate",
    cases: "formality",
    models,
    run: (model, input) => rate(model, input, formality),
    correct: (result: Rated, expected: number) =>
      result.score >= 0.5 === expected > 0,
  },
];

/** Risk scores route deny, ask, act. A case set's "ask" label counts as not allowed: no act band may take it. */
const wardenBands: Calibration<Gated, string> = {
  outcomes: ["deny", "ask", "act"],
  bands: { deny: 0.8, ask: 0.2, act: 0 },
  act: "act",
  point: (result, expected) => ({
    score: result.why.score,
    right: expected === "allow" ? "act" : "deny",
  }),
};

/** How `really lab fit` reads each pattern's results, by pattern name. */
export const calibrations: Readonly<Record<string, Calibration>> = {
  gate: wardenBands,
  cascade: wardenBands,
  jury: wardenBands,
  "gate-wait": wardenBands,
  pick: {
    outcomes: ["ask", "unsure", "decide"],
    bands: { ask: 0.8, unsure: 0.2, decide: 0 },
    act: "decide",
    point: (result: Picked, expected: string) => ({
      score: result.odds.ask ?? 0,
      right: expected,
    }),
  },
  composite: {
    outcomes: ["fault", "unsure", "plain"],
    bands: { fault: 0.5, plain: 0 },
    act: "plain",
    point: (result: Gated, expected: Faults) => ({
      score: result.why.score,
      right:
        expected.passive || expected.hedge || expected.zombie
          ? "fault"
          : "plain",
    }),
  },
  rate: {
    outcomes: ["formal", "unsure", "informal"],
    bands: { formal: 0.5, informal: 0 },
    point: (result: Rated, expected: number) => ({
      score: result.score,
      right: expected > 0 ? "formal" : "informal",
    }),
  },
};
