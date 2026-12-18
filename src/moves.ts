import { addCosts } from "./answer.ts";
import type { Answer, Spent } from "./answer.ts";
import { decide } from "./decide.ts";
import { ReallyError } from "./errors.ts";
import { decision } from "./decision.ts";
import type { Decision } from "./decision.ts";
import type { Model } from "./model.ts";
import { atomic } from "./patterns.ts";
import { classify, isUnanswered, locate, probability } from "./question.ts";
import type { LocateOdds, Question } from "./question.ts";
import { route, score } from "./route.ts";
import type { Bands, Trace } from "./route.ts";

/**
 * The customer interface. Each helper is a few lines of core; its doc shows
 * the expansion so you can drop down a level when a helper does not fit.
 */

/** Plain-sentence criteria, one probability each; or a Decision you declared. */
export type Criteria =
  Decision<any, Record<string, Question>> | Readonly<Record<string, string>>;

const asDecision = (
  name: string,
  criteria: Criteria,
): Decision<any, Record<string, Question>> =>
  "_tag" in criteria && criteria._tag === "Decision"
    ? (criteria as Decision<any, Record<string, Question>>)
    : atomic(name, criteria as Readonly<Record<string, string>>);

const spent = (answer: Answer): Spent => ({
  costUsd: answer.costUsd,
  latencyMs: answer.latencyMs,
});

export interface Gated extends Spent {
  readonly outcome: string;
  readonly why: Trace;
  readonly answer: Answer;
}

/**
 * Act, ask or deny. `criteria` are risks; the highest one routes.
 *
 * Core: `route(score.any(await decide(model, criteria, input)), bands)`
 */
export const gate = async (
  model: Model,
  input: unknown,
  criteria: Criteria,
  bands: Bands = { deny: 0.8, ask: 0.2, act: 0 },
): Promise<Gated> => {
  const answer = await decide(model, asDecision("gate", criteria), input);
  const why = route(score.any(answer), bands);
  return { outcome: why.outcome, why, answer, ...spent(answer) };
};

export interface Picked extends Spent {
  /** The top option, or "unsure" when its odds stay under `sure`. */
  readonly option: string;
  readonly odds: Readonly<Record<string, number>>;
  readonly why: Trace;
  readonly answer: Answer;
}

/**
 * One option out of a set, with the odds of each.
 *
 * Core: `decide(model, decision({ questions: { pick: classify(question, options) } }), input)`,
 * then `route(top odds, { pick: sure, unsure: 0 })`
 */
export const pick = async <const Option extends string>(
  model: Model,
  input: unknown,
  question: string,
  options: { readonly [O in Option]: string },
  settings: { readonly sure?: number } = {},
): Promise<Picked> => {
  const answer = await decide(
    model,
    decision({
      name: "pick",
      questions: { pick: classify(question, options) },
    }),
    input,
  );
  const odds = answer.odds.pick;
  if (isUnanswered(odds)) {
    throw new ReallyError("Unanswered", `pick: ${odds.description}`);
  }
  const why = route(odds.probabilities[odds.label], {
    pick: settings.sure ?? 0.8,
    unsure: 0,
  });
  return {
    option: why.outcome === "pick" ? odds.label : "unsure",
    odds: odds.probabilities,
    why,
    answer,
    ...spent(answer),
  };
};

export interface Ranked<Item> extends Spent {
  readonly top: ReadonlyArray<{ readonly item: Item; readonly odds: number }>;
}

/**
 * The `top` items most likely to meet `question`, asked all at once.
 *
 * Core: `Promise.all(items.map((item) => decide(model, decision({ questions: { fit: probability(question) } }), item)))`, sorted
 */
export const rank = async <Item>(
  model: Model,
  items: ReadonlyArray<Item>,
  question: string,
  settings: { readonly top?: number } = {},
): Promise<Ranked<Item>> => {
  const asked = decision({
    name: "rank",
    questions: { fit: probability(question) },
  });
  const answers = await Promise.all(
    items.map((item) => decide(model, asked, item)),
  );
  const scored = answers.map((answer, i) => ({
    item: items[i],
    odds: score.any(answer),
  }));
  return {
    top: scored
      .sort((a, b) => b.odds - a.odds)
      .slice(0, settings.top ?? items.length),
    costUsd: addCosts(answers.map((answer) => answer.costUsd)),
    latencyMs: Math.max(0, ...answers.map((answer) => answer.latencyMs)),
  };
};

export interface Rated extends Spent {
  readonly score: number;
  readonly answer: Answer;
}

/**
 * A weighted score over a rubric: `{ key: criterion }` weighs each 1, `{ key: [criterion, weight] }` sets it.
 *
 * Core: `score.weighted(await decide(model, atomic("rate", criteria), input), weights)`
 */
export const rate = async (
  model: Model,
  input: unknown,
  rubric: Readonly<
    Record<string, string | readonly [criterion: string, weight: number]>
  >,
): Promise<Rated> => {
  const entries = Object.entries(rubric).map(([key, value]) =>
    typeof value === "string"
      ? ([key, value, 1] as const)
      : ([key, value[0], value[1]] as const),
  );
  const answer = await decide(
    model,
    atomic(
      "rate",
      Object.fromEntries(entries.map(([key, text]) => [key, text])),
    ),
    input,
  );
  return {
    score: score.weighted(
      answer,
      Object.fromEntries(entries.map(([key, , weight]) => [key, weight])),
    ),
    answer,
    ...spent(answer),
  };
};

export interface Checked extends Spent {
  readonly outcome: string;
  readonly odds: number;
  readonly why: Trace;
  readonly answer: Answer;
}

const claimCheck = decision({
  name: "check",
  questions: {
    supported: probability(
      "The `source` text states or directly implies the `claim`.",
      {
        false: "The source does not support the claim, or contradicts it",
        true: "The source supports the claim",
      },
    ),
  },
});

/**
 * Is `claim` supported by `source`?
 *
 * Core: `route(score.any(await decide(model, claimCheck, { claim, source })), bands)`
 */
export const check = async (
  model: Model,
  claim: string,
  source: string,
  bands: Bands = { supported: 0.8, unsure: 0.2, unsupported: 0 },
): Promise<Checked> => {
  const answer = await decide(model, claimCheck, { claim, source });
  const why = route(score.any(answer), bands);
  return {
    outcome: why.outcome,
    odds: why.score,
    why,
    answer,
    ...spent(answer),
  };
};

export interface Found extends Spent {
  /** Null when the target is likely absent: a locate answer always holds a box. */
  readonly box: LocateOdds["box"] | null;
  readonly odds: number;
  readonly why: Trace;
  readonly answer: Answer;
}

/**
 * A box around `target` in a PNG or JPEG image (280–1568 px a side), or null.
 * Needs a model that reads images: typesafe/jev-1.14.0 or later, not OpenRouter.
 *
 * Core: `decide(model, decision({ questions: { present: probability(...), box: locate("image", target) } }), { image })`,
 * then `route(present, { found: sure, absent: 0 })`
 */
export const find = async (
  model: Model,
  image: unknown,
  target: string,
  settings: { readonly sure?: number } = {},
): Promise<Found> => {
  const asked = decision({
    name: "find",
    questions: {
      present: probability(`\`image\` shows ${target}`),
      box: locate("image", target),
    },
  });
  const answer = await decide(model, asked, { image });
  const why = route(score.any(answer, ["present"]), {
    found: settings.sure ?? 0.5,
    absent: 0,
  });
  const box = answer.odds.box;
  return {
    box: why.outcome === "found" && !isUnanswered(box) ? box.box : null,
    odds: why.score,
    why,
    answer,
    ...spent(answer),
  };
};

/**
 * Classify each state of a stream; call `onChange` when the outcome changes.
 *
 * Core: `for await (const state of states) decide(model, decision({ questions: { state: classify(question, outcomes) } }), state)`
 */
export const watch = async <const Outcome extends string>(
  model: Model,
  states: AsyncIterable<unknown>,
  question: string,
  outcomes: { readonly [O in Outcome]: string },
  onChange: (change: {
    readonly outcome: Outcome;
    readonly previous: Outcome | undefined;
    readonly answer: Answer;
  }) => void,
): Promise<void> => {
  const asked = decision({
    name: "watch",
    questions: { state: classify(question, outcomes) },
  });
  let previous: Outcome | undefined;
  for await (const state of states) {
    const answer = await decide(model, asked, state);
    const odds = answer.odds.state;
    if (isUnanswered(odds)) {
      continue;
    }
    if (odds.label !== previous) {
      onChange({ outcome: odds.label, previous, answer });
      previous = odds.label;
    }
  }
};
