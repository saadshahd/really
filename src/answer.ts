import type { Json, OddsOf, Question } from "./question.ts";

/** What a call spent: money and time. Wrappers add these up. */
export interface Spent {
  /** USD; undefined when the provider reported no cost and prices.ts has no row. */
  readonly costUsd: number | undefined;
  readonly latencyMs: number;
}

/** One decision answered: odds per outcome per question, plus what it spent and who answered. */
export interface Answer<
  Qs extends Record<string, Question> = Record<string, Question>,
> extends Spent {
  readonly decision: string;
  readonly model: string;
  readonly input: Json;
  readonly odds: OddsOf<Qs>;
  readonly usage: {
    readonly inputTokens?: number | undefined;
    readonly outputTokens?: number | undefined;
  };
}

/** Sum of costs; undefined when any is unknown. */
export const addCosts = (
  costs: ReadonlyArray<number | undefined>,
): number | undefined =>
  costs.reduce<number | undefined>(
    (sum, cost) =>
      sum === undefined || cost === undefined ? undefined : sum + cost,
    0,
  );
