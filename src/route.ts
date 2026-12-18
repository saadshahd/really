import type { Answer } from "./answer.ts";
import { ReallyError } from "./errors.ts";
import { isUnanswered } from "./question.ts";
import type { Odds, Unanswered } from "./question.ts";

/** Outcome → the lowest score that takes it, such as { deny: 0.8, ask: 0.2, act: 0 }. */
export type Bands = Readonly<Record<string, number>>;

/** Why a score took its route: the outcome, the routes not taken, and the margin to each band's edge. */
export interface Trace {
  readonly score: number;
  readonly outcome: string;
  readonly notTaken: ReadonlyArray<string>;
  /** Score minus each band's lowest score; the taken band's margin says how close the call was. */
  readonly margins: Readonly<Record<string, number>>;
}

/** The band a score falls in, with its Trace. Pure: it never acts. Give one band at 0 so every score lands. */
export const route = (score: number, bands: Bands): Trace => {
  const sorted = Object.entries(bands).sort((a, b) => b[1] - a[1]);
  const taken = sorted.find(([, lowest]) => score >= lowest);
  if (taken === undefined) {
    throw new ReallyError(
      "InvalidInput",
      `score ${score} is under every band; give one band at 0`,
    );
  }
  return {
    score,
    outcome: taken[0],
    notTaken: sorted
      .filter(([outcome]) => outcome !== taken[0])
      .map(([outcome]) => outcome),
    margins: Object.fromEntries(
      sorted.map(([outcome, lowest]) => [outcome, score - lowest]),
    ),
  };
};

/** One question's answer as a number in [0, 1]: P(true) for a probability, position on the scale for a rate. */
const valueOf = (key: string, odds: Odds | Unanswered | undefined): number => {
  if (odds === undefined || isUnanswered(odds)) {
    throw new ReallyError(
      "Unanswered",
      `${key}: ${odds?.description ?? "no answer"}`,
    );
  }
  if ("probability" in odds) {
    return odds.probability;
  }
  if ("rating" in odds) {
    return odds.rating / (Object.keys(odds.probabilities).length - 1);
  }
  throw new ReallyError(
    "InvalidInput",
    `${key}: score pools probability and rate answers only`,
  );
};

const values = (answer: Answer, keys?: ReadonlyArray<string>) =>
  (keys ?? Object.keys(answer.odds)).map((key) =>
    valueOf(key, answer.odds[key]),
  );

/** Pool an answer's probability and rate questions into one score. `keys` picks questions; default all. */
export const score = {
  /** Every part must hold: the lowest. */
  all: (answer: Answer, keys?: ReadonlyArray<string>): number =>
    Math.min(...values(answer, keys)),
  /** Any part is enough, as a veto: the highest. */
  any: (answer: Answer, keys?: ReadonlyArray<string>): number =>
    Math.max(...values(answer, keys)),
  /** Chance at least one part holds, if they are independent. */
  noisyOr: (answer: Answer, keys?: ReadonlyArray<string>): number =>
    1 -
    values(answer, keys).reduce((product, value) => product * (1 - value), 1),
  /** Weighted mean over the questions named in `weights`. */
  weighted: (
    answer: Answer,
    weights: Readonly<Record<string, number>>,
  ): number => {
    const keys = Object.keys(weights);
    const total = keys.reduce((sum, key) => sum + weights[key], 0);
    return (
      values(answer, keys).reduce(
        (sum, value, i) => sum + value * weights[keys[i]],
        0,
      ) / total
    );
  },
};
