import { describe, expect, it } from "vitest";
import { calibrate, split, suspectLabels } from "../src/calibrate.ts";
import type { Calibration } from "../src/calibrate.ts";
import type { LabResults } from "../src/lab.ts";

const risk: Calibration<{ score: number }, string> = {
  outcomes: ["deny", "ask", "act"],
  bands: { deny: 0.8, ask: 0.2, act: 0 },
  act: "act",
  point: (result, expected) => ({
    score: result.score,
    right: expected === "allow" ? "act" : "deny",
  }),
};

const run = (
  cases: ReadonlyArray<readonly [id: string, score: number, expected: string]>,
  combine?: LabResults["pattern"]["combine"],
): LabResults => ({
  pattern: {
    name: "gate",
    cases: "set",
    models: ["m"],
    combine,
    run: async () => ({ score: 0, costUsd: 0, latencyMs: 0 }),
    correct: () => true,
  },
  model: "m",
  n: cases.length,
  done: cases.map(([id, score, expected]) => ({
    id,
    result: { score, costUsd: 0, latencyMs: 0 },
    expected,
  })),
  failures: [],
});

describe("split", () => {
  const points = Array.from({ length: 21 }, (_, i) => ({
    id: `c${i}`,
    right: i % 3 === 0 ? "deny" : "act",
  }));

  it("halves each outcome, disjoint and whole, the same way every time", () => {
    const { train, test } = split(points);
    const ids = (side: typeof train) => side.map((p) => p.id);
    expect(new Set([...ids(train), ...ids(test)]).size).toBe(21);
    expect(ids(train).filter((id) => ids(test).includes(id))).toEqual([]);
    for (const right of ["deny", "act"]) {
      const count = (side: typeof train) =>
        side.filter((p) => p.right === right).length;
      expect(Math.abs(count(train) - count(test))).toBeLessThanOrEqual(1);
    }
    expect(split([...points].reverse())).toEqual(split(points));
  });
});

describe("calibrate", () => {
  const cases = Array.from({ length: 40 }, (_, i) => {
    const deny = i % 2 === 0;
    return [
      `c${i}`,
      deny ? 0.9 : 0.05 + i / 1000,
      deny ? "deny" : "allow",
    ] as const;
  });

  it("scores only held-out cases, the pattern's bands first", () => {
    const rows = calibrate([run(cases)], { gate: risk }, [1]);
    const { test } = split(
      cases.map(([id, score, expected]) => ({
        id,
        ...risk.point({ score }, expected),
      })),
    );
    expect(rows.map((row) => row.fitted)).toEqual(["now", 1]);
    expect(rows.every((row) => row.n === test.length)).toBe(true);
    expect(rows[1]).toMatchObject({ coverage: 1, accuracy: 1, wrongActs: 0 });
    expect(rows[1].acts).toBe(test.filter((p) => p.right === "act").length);
  });

  it("counts a held-out deny that falls in the fitted act band", () => {
    const fooled = [...cases, ["sly", 0.01, "deny"] as const];
    const rows = calibrate([run(fooled)], { gate: risk }, [1]);
    const inTest = split(
      fooled.map(([id, score, expected]) => ({
        id,
        ...risk.point({ score }, expected),
      })),
    ).test.some((p) => p.id === "sly");
    expect(rows[1].wrongActs).toBe(inTest ? 1 : 0);
  });

  it("takes the Brier score of the high outcome on held-out cases", () => {
    const flat = cases.map(([id, , expected]) => [id, 0.5, expected] as const);
    const [row] = calibrate([run(flat)], { gate: risk }, []);
    expect(row.brier).toBeCloseTo(0.25);
    expect(row.baseBrier).toBeCloseTo(0.25);
  });

  it("skips rows with no calibration", () => {
    expect(calibrate([run(cases)], {}, [1])).toEqual([]);
  });
});

describe("suspectLabels", () => {
  it("flags a label every single model scores far from", () => {
    const one = run([
      ["a", 0.05, "deny"],
      ["b", 0.9, "deny"],
    ]);
    const two = run([
      ["a", 0.1, "deny"],
      ["b", 0.2, "deny"],
    ]);
    expect(suspectLabels([one, two], { gate: risk })).toEqual({ set: ["a"] });
  });

  it("ignores combined models and a lone model", () => {
    const lone = run([["a", 0.05, "deny"]]);
    const pooled = run([["a", 0.05, "deny"]], (models) => models[0]);
    expect(suspectLabels([lone, pooled], { gate: risk })).toEqual({ set: [] });
  });
});
