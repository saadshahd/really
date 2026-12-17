import type { Bands } from "./route.ts";

/** Bands fitted from labelled scores, with what they cover. */
export interface Fitted {
  readonly bands: Bands;
  /** Share of points outside the middle band. */
  readonly coverage: number;
  /** Share of covered points whose band is their right outcome. */
  readonly accuracy: number;
}

/**
 * Fit three bands from labelled scores (each a Trace's score and the outcome
 * that was right). `high` takes the lowest score whose side holds at least
 * `accuracy` right; `low` the scores under the highest edge whose side does.
 * The middle band between them is the price of the accuracy asked for.
 */
export const fit = (
  points: ReadonlyArray<{ readonly score: number; readonly right: string }>,
  options: {
    readonly accuracy: number;
    readonly outcomes: readonly [high: string, middle: string, low: string];
  },
): Fitted => {
  const [high, middle, low] = options.outcomes;
  const scores = [...new Set(points.map((point) => point.score))].sort(
    (a, b) => a - b,
  );
  const precision = (
    side: ReadonlyArray<{ readonly right: string }>,
    want: string,
  ) =>
    side.length === 0
      ? 1
      : side.filter((point) => point.right === want).length / side.length;
  const highEdge =
    scores.find(
      (t) =>
        precision(
          points.filter((p) => p.score >= t),
          high,
        ) >= options.accuracy,
    ) ?? Infinity;
  const middleEdge =
    [...scores, Infinity]
      .filter((t) => t <= highEdge)
      .reverse()
      .find(
        (t) =>
          precision(
            points.filter((p) => p.score < t),
            low,
          ) >= options.accuracy,
      ) ?? 0;
  const outcomeOf = (score: number) =>
    score >= highEdge ? high : score >= middleEdge ? middle : low;
  const covered = points.filter((p) => outcomeOf(p.score) !== middle);
  return {
    bands: {
      [high]: highEdge,
      [middle]: middleEdge,
      [low]: Math.min(0, middleEdge),
    },
    coverage: points.length === 0 ? 0 : covered.length / points.length,
    accuracy:
      covered.length === 0
        ? 1
        : covered.filter((p) => outcomeOf(p.score) === p.right).length /
          covered.length,
  };
};
