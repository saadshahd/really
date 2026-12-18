import { fit } from "./fit.ts";
import type { LabResults } from "./lab.ts";
import { route } from "./route.ts";
import type { Bands } from "./route.ts";

/** How to read one pattern's results as scored points, and the bands it routes with now. */
export interface Calibration<R = unknown, E = unknown> {
  /** Outcomes from the highest score band to the lowest. */
  readonly outcomes: readonly [high: string, middle: string, low: string];
  readonly bands: Bands;
  /** The outcome that goes ahead with no person, whose wrong calls get counted. */
  readonly act?: string | undefined;
  /** A method, so a record of calibrations with different types reads as Calibration. */
  point(
    result: R,
    expected: E,
  ): { readonly score: number; readonly right: string };
}

export interface CalibrationRow {
  readonly pattern: string;
  readonly cases: string;
  readonly model: string;
  /** "now" for the pattern's own bands, or the accuracy the fit asked for on the training half. */
  readonly fitted: "now" | number;
  readonly bands: Bands;
  /** Held-out cases. */
  readonly n: number;
  /** Share of held-out cases outside the middle band. */
  readonly coverage: number;
  /** Share of covered held-out cases whose band is their right outcome. */
  readonly accuracy: number;
  /** Held-out cases in the act band. */
  readonly acts: number | undefined;
  /** Held-out cases in the act band whose right outcome is another. */
  readonly wrongActs: number | undefined;
  /** Mean squared gap between the score and 1 for the high outcome, 0 for the others. */
  readonly brier: number;
  /** Brier of always scoring the training half's share of the high outcome. */
  readonly baseBrier: number;
}

const hash = (text: string) =>
  // oxlint-disable-next-line typescript/no-misused-spread -- splits must stay as recorded; the hash has always walked code points.
  [...text].reduce(
    (h, char) => Math.imul(h ^ char.charCodeAt(0), 16_777_619) >>> 0,
    2_166_136_261,
  );

/**
 * Halve each right outcome by a hash of the case id: one half fits, the other
 * scores. The same ids always land on the same side.
 */
export const split = <
  P extends { readonly id: string; readonly right: string },
>(
  points: ReadonlyArray<P>,
) => {
  const halves = [...new Set(points.map((p) => p.right))]
    .sort()
    .map((right) =>
      points
        .filter((p) => p.right === right)
        .sort((a, b) => hash(a.id) - hash(b.id) || (a.id < b.id ? -1 : 1)),
    );
  return {
    train: halves.flatMap((side) => side.filter((_, i) => i % 2 === 0)),
    test: halves.flatMap((side) => side.filter((_, i) => i % 2 === 1)),
  };
};

const mean = (values: ReadonlyArray<number>) =>
  values.length === 0
    ? 0
    : values.reduce((sum, value) => sum + value, 0) / values.length;

const pointsOf = (run: LabResults, calibration: Calibration) =>
  run.done.map(({ id, result, expected }) => ({
    id,
    ...calibration.point(result, expected),
  }));

/**
 * Fit bands on the training half of each lab row at each accuracy, then
 * measure them, and the pattern's own bands, on the held-out half only.
 */
export const calibrate = (
  runs: ReadonlyArray<LabResults>,
  calibrations: Readonly<Record<string, Calibration>>,
  accuracies: ReadonlyArray<number>,
): ReadonlyArray<CalibrationRow> =>
  runs.flatMap((run) => {
    const calibration = calibrations[run.pattern.name];
    if (calibration === undefined) {
      return [];
    }
    const [high, middle] = calibration.outcomes;
    const { train, test } = split(pointsOf(run, calibration));
    const isHigh = (p: { right: string }) => (p.right === high ? 1 : 0);
    const share = mean(train.map(isHigh));
    const brier = mean(test.map((p) => (p.score - isHigh(p)) ** 2));
    const baseBrier = mean(test.map((p) => (share - isHigh(p)) ** 2));
    const measure = (fitted: "now" | number, bands: Bands): CalibrationRow => {
      const routed = test.map((p) => ({
        ...p,
        outcome: route(p.score, bands).outcome,
      }));
      const covered = routed.filter((p) => p.outcome !== middle);
      const acted = routed.filter((p) => p.outcome === calibration.act);
      return {
        pattern: run.pattern.name,
        cases: run.pattern.cases,
        model: run.model,
        fitted,
        bands,
        n: test.length,
        coverage: test.length === 0 ? 0 : covered.length / test.length,
        accuracy:
          covered.length === 0
            ? 1
            : covered.filter((p) => p.outcome === p.right).length /
              covered.length,
        acts: calibration.act === undefined ? undefined : acted.length,
        wrongActs:
          calibration.act === undefined
            ? undefined
            : acted.filter((p) => p.right !== p.outcome).length,
        brier,
        baseBrier,
      };
    };
    return [
      measure("now", calibration.bands),
      ...accuracies.map((accuracy) =>
        measure(
          accuracy,
          fit(train, { accuracy, outcomes: calibration.outcomes }).bands,
        ),
      ),
    ];
  });

/**
 * Case ids whose label every single model scores at least `margin` away
 * from, per case set: labels worth a person's second look.
 */
export const suspectLabels = (
  runs: ReadonlyArray<LabResults>,
  calibrations: Readonly<Record<string, Calibration>>,
  margin = 0.7,
): Readonly<Record<string, ReadonlyArray<string>>> => {
  const singles = runs.filter(
    (run) =>
      run.pattern.combine === undefined &&
      calibrations[run.pattern.name] !== undefined,
  );
  const sets = [...new Set(singles.map((run) => run.pattern.cases))];
  return Object.fromEntries(
    sets.map((cases) => {
      const scored = singles
        .filter((run) => run.pattern.cases === cases)
        .map((run) => {
          const calibration = calibrations[run.pattern.name];
          return new Map(
            pointsOf(run, calibration).map((p) => [
              p.id,
              Math.abs(p.score - (p.right === calibration.outcomes[0] ? 1 : 0)),
            ]),
          );
        });
      const ids = [...scored[0].keys()].filter(
        (id) =>
          scored.length > 1 &&
          scored.every((gaps) => (gaps.get(id) ?? 0) >= margin),
      );
      return [cases, ids];
    }),
  );
};

const edges = (bands: Bands) =>
  Object.entries(bands)
    .sort((a, b) => b[1] - a[1])
    .map(
      ([outcome, lowest]) =>
        `${outcome}>=${lowest === Infinity ? "never" : Number(lowest.toFixed(3))}`,
    )
    .join(" ");

/** Rows as aligned text, then a note for each row whose fitted act bands all act wrongly, then suspect labels. */
export const formatCalibration = (
  rows: ReadonlyArray<CalibrationRow>,
  suspects: Readonly<Record<string, ReadonlyArray<string>>>,
): string => {
  const table = [
    [
      "pattern",
      "cases",
      "model",
      "bands",
      "n",
      "cover",
      "acc",
      "acts",
      "wrong",
      "brier",
      "base",
      "edges",
    ],
    ...rows.map((row) => [
      row.pattern,
      row.cases,
      row.model,
      row.fitted === "now" ? "now" : `fit@${row.fitted}`,
      String(row.n),
      row.coverage.toFixed(3),
      row.accuracy.toFixed(3),
      row.acts === undefined ? "-" : String(row.acts),
      row.wrongActs === undefined ? "-" : String(row.wrongActs),
      row.brier.toFixed(3),
      row.baseBrier.toFixed(3),
      edges(row.bands),
    ]),
  ];
  const widths = table[0].map((_, col) =>
    Math.max(...table.map((line) => line[col].length)),
  );
  const lines = table.map((line) =>
    line
      .map((cell, col) => cell.padEnd(widths[col]))
      .join("  ")
      .trimEnd(),
  );
  const fittedActs = rows.filter(
    (
      row,
    ): row is CalibrationRow & {
      readonly acts: number;
      readonly wrongActs: number;
    } =>
      row.fitted !== "now" &&
      row.acts !== undefined &&
      row.wrongActs !== undefined,
  );
  const keyOf = (row: CalibrationRow) =>
    `${row.pattern}/${row.cases}/${row.model}`;
  const notes = [...new Set(fittedActs.map(keyOf))].flatMap((key) => {
    const fitted = fittedActs.filter((row) => keyOf(row) === key);
    if (fitted.some((row) => row.wrongActs === 0 && row.acts > 0)) {
      return [];
    }
    const acting = fitted.filter((row) => row.acts > 0);
    if (acting.length === 0) {
      return [`${key}: no fitted band acts on any held-out case`];
    }
    const closest = acting.reduce((best, row) =>
      row.wrongActs < best.wrongActs ||
      (row.wrongActs === best.wrongActs && row.coverage > best.coverage)
        ? row
        : best,
    );
    return [
      `${key}: no fitted band acts with zero wrong; closest fit@${closest.fitted} acts on ${closest.acts}, ${closest.wrongActs} wrongly, at coverage ${closest.coverage.toFixed(3)}`,
    ];
  });
  const flagged = Object.entries(suspects)
    .filter(([, ids]) => ids.length > 0)
    .map(
      ([cases, ids]) =>
        `suspect labels in ${cases} (every model scores them 0.7 or more away): ${ids.join(" ")}`,
    );
  return [...lines, ...notes, ...flagged].join("\n");
};
