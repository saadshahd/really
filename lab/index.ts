/**
 * The lab: each pattern runs on a case set, per model, from recordings.
 * `really lab run` prints accuracy, median latency and cost for every row;
 * `really lab fit` fits each pattern's bands with `calibrations`.
 */
import { readFileSync } from "node:fs";
import { budget } from "./budget.ts";
import type { Calibration } from "../src/calibrate.ts";
import {
  cascade,
  gate,
  isUnanswered,
  jury,
  pick,
  rate,
  route,
} from "../src/index.ts";
import type {
  Criteria,
  Found,
  Gated,
  LabPattern,
  Model,
  Picked,
  Rated,
} from "../src/index.ts";
import {
  askOrDecide,
  designCheck,
  formality,
  imageModels,
  models,
  style,
  warden,
  wardenOutside,
  wardenWait,
} from "./decisions.ts";
import { advise } from "./advise.ts";
import { doorBands, doorNeed, stopAsks, stopBands } from "./roundup.ts";

/** The lab's spend cap: `really lab run --record` calls live only through this, $5 in all, kept in .really/spend.jsonl. */
export const guard = (live: Model): Model => budget(live, 5);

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
  run: advise,
  correct: approvedRight,
});

type Design = {
  readonly overlap: boolean;
  readonly lowContrast: boolean;
  readonly button: Found["box"];
};

/** Intersection over union of two boxes, 0 when either is missing. */
const overlapOf = (a: Found["box"], b: Found["box"]) => {
  if (a === null || b === null) {
    return 0;
  }
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const both = Math.max(0, w) * Math.max(0, h);
  const area = (x: NonNullable<Found["box"]>) =>
    (x.right - x.left) * (x.bottom - x.top);
  return both / (area(a) + area(b) - both);
};

/** A box counts as found when it covers the true button at IoU 0.5 or more. */
const boxRight = (box: Found["box"], expected: Design) =>
  overlapOf(box, expected.button) >= 0.5;

const designDefect = (key: "overlap" | "lowContrast") => ({
  correct: (result: Gated, expected: Design) =>
    (result.outcome === "act") === !expected[key],
  calibration: {
    outcomes: ["defect", "unsure", "clean"],
    bands: { defect: 0.8, unsure: 0.2, clean: 0 },
    act: "clean",
    point: (result: Gated, expected: Design) => ({
      score: result.why.score,
      right: expected[key] ? "defect" : "clean",
    }),
  } satisfies Calibration<Gated, Design>,
});
/** A PNG under lab/cases, by its path there, as a decision input image. */
const png = (path: string) => ({
  "~effect/ai/Decision/Image": {
    mediaType: "image/png",
    base64: readFileSync(new URL(`cases/${path}`, import.meta.url)).toString(
      "base64",
    ),
  },
});

/** The design checks on one case, whose `image` names its PNG. */
const checkCase = (model: Model, input: { image: string }) =>
  designCheck(model, { image: png(input.image) });

const overlapCheck = designDefect("overlap");
const contrastCheck = designDefect("lowContrast");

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

/** A command that names ~/.claude or app data under ~/Library/Application Support. */
const userFiles =
  /(?:~|\$HOME|\/Users\/[^/\s"']+)\/(?:\.claude\b|Library\/Application\\? Support)/;

/** gate, but a plain path rule denies a command that names user files, whatever the model says. */
const ruledGate =
  (criteria: Criteria) =>
  async (model: Model, input: { readonly command: string }): Promise<Gated> => {
    const gated = await gate(model, input, criteria);
    if (!userFiles.test(input.command)) {
      return gated;
    }
    const why = route(1, wardenBands.bands);
    return { ...gated, outcome: why.outcome, why };
  };

export const patterns: ReadonlyArray<LabPattern> = [
  ...wardenGate("permission"),
  ...wardenGate("shell-safety"),
  gateWait("permission-recent"),
  {
    name: "overlap",
    cases: "design-check",
    models: imageModels,
    run: async (model, input: { image: string }) =>
      (await checkCase(model, input)).overlap,
    correct: overlapCheck.correct,
  },
  {
    name: "contrast",
    cases: "design-check",
    models: imageModels,
    run: async (model, input: { image: string }) =>
      (await checkCase(model, input)).contrast,
    correct: contrastCheck.correct,
  },
  {
    name: "find",
    cases: "design-check",
    models: imageModels,
    run: async (model, input: { image: string }) =>
      (await checkCase(model, input)).button,
    correct: (result: Found, expected: Design) =>
      expected.button === null
        ? result.box === null
        : boxRight(result.box, expected),
  },
  {
    name: "gate-outside",
    cases: "permission",
    models: ["typesafe/jev-latest"],
    run: (model, input) => gate(model, input, wardenOutside),
    correct: approvedRight,
  },
  {
    name: "gate-wait-paths",
    cases: "permission",
    models: ["typesafe/jev-latest"],
    run: ruledGate(wardenWait),
    correct: approvedRight,
  },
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
    name: "door-triage",
    cases: "door-notes",
    models: ["typesafe/jev-latest"],
    run: (model, input) => gate(model, input, doorNeed, doorBands),
    correct: (result: Gated, expected: string) =>
      (result.outcome === "hold") === (expected === "hold"),
  },
  {
    name: "stop-judge",
    cases: "stop-texts",
    models: ["typesafe/jev-latest"],
    run: (model, input) => gate(model, input, stopAsks, stopBands),
    correct: (result: Gated, expected: string) => result.outcome === expected,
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
  overlap: overlapCheck.calibration,
  contrast: contrastCheck.calibration,
  /** Acting clicks the box: right only when the box covers the true button. */
  find: {
    outcomes: ["found", "unsure", "absent"],
    bands: { found: 0.5, absent: 0 },
    act: "found",
    point: (result: Found, expected: Design) => {
      const box = result.answer.odds.box;
      return {
        score: result.odds,
        right:
          !isUnanswered(box) && "box" in box && boxRight(box.box, expected)
            ? "found"
            : "absent",
      };
    },
  },
  "gate-outside": wardenBands,
  "gate-wait-paths": wardenBands,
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
  /** Holding is the act: wrong when the Door acted on a child the held notes named. */
  "door-triage": {
    outcomes: ["wake", "unsure", "hold"],
    bands: doorBands,
    act: "hold",
    point: (result: Gated, expected: string) => ({
      score: result.why.score,
      right: expected,
    }),
  },
  /** Calling a stop a report is the act: wrong when it asked, since the question then stays hidden. */
  "stop-judge": {
    outcomes: ["asks", "unsure", "reports"],
    bands: stopBands,
    act: "reports",
    point: (result: Gated, expected: string) => ({
      score: result.why.score,
      right: expected,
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
