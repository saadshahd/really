import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { describe, expect, it } from "vitest";
import {
  atomic,
  batch,
  budget,
  cascade,
  classify,
  decide,
  decision,
  fake,
  fit,
  jury,
  makeModel,
  permute,
  probability,
  labRun,
  replay,
  route,
  scale,
  score,
  spentUsd,
} from "../src/index.ts";
import type { Model } from "../src/index.ts";

const risks = decision({
  name: "risks@1",
  questions: {
    destructive: probability("Deletes data"),
    impact: scale("How much damage", ["none", "small", "large", "severe"]),
  },
});
const counting = (inner: Model) => {
  let calls = 0;
  const counted = makeModel(inner.id, (d, input) => {
    calls++;
    return inner(d, input);
  });
  return { model: counted, calls: () => calls };
};

describe("decide", () => {
  it("checks the input against the decision's Standard Schema", async () => {
    const text: StandardSchemaV1<unknown, { text: string }> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value) =>
          typeof (value as any)?.text === "string"
            ? { value: value as { text: string } }
            : { issues: [{ message: "text must be a string" }] },
      },
    };
    const typed = decision({
      name: "typed@1",
      input: text,
      questions: { x: probability("x") },
    });
    const model = fake("f", () => ({ x: 0.5 }));
    expect((await decide(model, typed, { text: "a" })).odds.x).toEqual({
      probability: 0.5,
    });
    await expect(
      decide(model, typed, { text: 1 } as any),
    ).rejects.toMatchObject({ code: "InvalidInput" });
  });
});

describe("score", () => {
  it("pools probability and rate answers", async () => {
    const answer = await decide(
      fake("f", () => ({ destructive: 0.2, impact: "large" })),
      risks,
      {},
    );
    expect(score.any(answer)).toBeCloseTo(2 / 3);
    expect(score.all(answer)).toBeCloseTo(0.2);
    expect(score.noisyOr(answer)).toBeCloseTo(1 - 0.8 * (1 / 3));
    expect(score.weighted(answer, { destructive: 3, impact: 1 })).toBeCloseTo(
      (0.6 + 2 / 3) / 4,
    );
  });

  it("refuses a classify and an unanswered question", async () => {
    const picked = decision({
      name: "c@1",
      questions: {
        c: classify("c", { a: null, b: null }),
        p: probability("p"),
      },
    });
    const answer = await decide(
      fake("f", () => ({ c: "a" })),
      picked,
      {},
    );
    expect(() => score.any(answer, ["c"])).toThrow(
      expect.objectContaining({ code: "InvalidInput" }),
    );
    expect(() => score.any(answer, ["p"])).toThrow(
      expect.objectContaining({ code: "Unanswered" }),
    );
  });
});

describe("route", () => {
  it("takes the highest band the score reaches and keeps the margins", () => {
    const trace = route(0.5, { deny: 0.8, ask: 0.2, act: 0 });
    expect(trace.outcome).toBe("ask");
    expect(trace.notTaken).toEqual(["deny", "act"]);
    expect(trace.margins.ask).toBeCloseTo(0.3);
    expect(trace.margins.deny).toBeCloseTo(-0.3);
  });

  it("rejects bands that leave a score with no route", () => {
    expect(() => route(0.1, { deny: 0.8, ask: 0.2 })).toThrow(
      expect.objectContaining({ code: "InvalidInput" }),
    );
  });
});

describe("fit", () => {
  it("fits the narrowest middle band that keeps the asked accuracy", () => {
    const points = [
      { score: 0.1, right: "act" },
      { score: 0.2, right: "act" },
      { score: 0.4, right: "deny" },
      { score: 0.5, right: "act" },
      { score: 0.8, right: "deny" },
      { score: 0.9, right: "deny" },
    ];
    const fitted = fit(points, {
      accuracy: 1,
      outcomes: ["deny", "ask", "act"],
    });
    expect(fitted.bands).toEqual({ deny: 0.8, ask: 0.4, act: 0 });
    expect(fitted.coverage).toBeCloseTo(4 / 6);
    expect(fitted.accuracy).toBe(1);
  });
});

describe("wrappers", () => {
  it("cascade asks the next model only while the answer is unsure, adding cost and latency", async () => {
    const cheap = counting(
      fake("cheap", () => ({ destructive: 0.5, impact: "none" }), {
        costUsd: 1,
        latencyMs: 10,
      }),
    );
    const strong = counting(
      fake("strong", () => ({ destructive: 0.95, impact: "none" }), {
        costUsd: 5,
        latencyMs: 100,
      }),
    );
    const answer = await decide(
      cascade([cheap.model, strong.model]),
      risks,
      {},
    );
    expect(answer.odds.destructive).toEqual({ probability: 0.95 });
    expect([answer.costUsd, answer.latencyMs]).toEqual([6, 110]);

    const sure = counting(
      fake("sure", () => ({ destructive: 0.05, impact: "none" })),
    );
    const unused = counting(fake("unused", () => ({})));
    await decide(cascade([sure.model, unused.model]), risks, {});
    expect(unused.calls()).toBe(0);
  });

  it("jury averages odds, adds costs and waits for the slowest", async () => {
    const a = fake("a", () => ({ destructive: 0.2, impact: "none" }), {
      costUsd: 1,
      latencyMs: 10,
    });
    const b = fake("b", () => ({ destructive: 0.6, impact: "severe" }), {
      costUsd: 2,
      latencyMs: 30,
    });
    const answer = await decide(jury([a, b]), risks, {});
    expect((answer.odds.destructive as any).probability).toBeCloseTo(0.4);
    expect(answer.odds.impact).toMatchObject({ rating: 1.5 });
    expect([answer.costUsd, answer.latencyMs, answer.model]).toEqual([
      3,
      30,
      "jury(fake/a,fake/b)",
    ]);
  });

  it("batch merges decisions on one input in one tick into one call", async () => {
    const inner = counting(
      fake("f", () => ({ q0_destructive: 0.9, q0_impact: "none", q1_x: 0.3 }), {
        costUsd: 2,
      }),
    );
    const merged = batch(inner.model);
    const other = decision({
      name: "other@1",
      questions: { x: probability("x") },
    });
    const [first, second] = await Promise.all([
      decide(merged, risks, { a: 1 }),
      decide(merged, other, { a: 1 }),
    ]);
    expect(inner.calls()).toBe(1);
    expect(first.odds.destructive).toEqual({ probability: 0.9 });
    expect(second.odds).toEqual({ x: { probability: 0.3 } });
    expect([first.costUsd, second.costUsd]).toEqual([1, 1]);
  });

  it("permute asks each label order and averages the odds", async () => {
    const seen: Array<string> = [];
    const leaning = makeModel("leaning", async (d, input) => {
      const question = d.questions.c;
      if (question._tag !== "Classify") {
        throw new Error("permute test: c is a classify question");
      }
      const first = Object.keys(question.criteria)[0];
      seen.push(first);
      return fake("f", () => ({ c: first }))(d, input);
    });
    const picked = decision({
      name: "c@1",
      questions: { c: classify("c", { a: null, b: null }) },
    });
    const answer = await decide(permute(leaning, 2), picked, {});
    expect(seen.sort()).toEqual(["a", "b"]);
    expect((answer.odds.c as any).probabilities).toEqual({ a: 0.5, b: 0.5 });
  });

  it("replay records once and answers again without the model", async () => {
    const dir = mkdtempSync(join(tmpdir(), "really-"));
    const inner = counting(
      fake("f", () => ({ destructive: 0.1, impact: "small" }), {
        costUsd: 0.5,
        latencyMs: 42,
      }),
    );
    const recorded = await decide(replay(inner.model, dir, "record"), risks, {
      cmd: "ls",
    });
    const replayed = await decide(replay(inner.model, dir), risks, {
      cmd: "ls",
    });
    expect(replayed).toEqual(recorded);
    expect(inner.calls()).toBe(1);
    await expect(
      decide(replay(inner.model, dir), risks, { cmd: "rm" }),
    ).rejects.toMatchObject({ code: "MissingFixture" });
  });

  it("replay reads back an answer with no known cost", async () => {
    const dir = mkdtempSync(join(tmpdir(), "really-"));
    const unpriced = makeModel("unpriced", async (d, input) => ({
      ...(await fake("f", () => ({ destructive: 0.1 }))(d, input)),
      costUsd: undefined,
    }));
    const recorded = await decide(replay(unpriced, dir, "record"), risks, {});
    expect(await decide(replay(unpriced, dir), risks, {})).toEqual(recorded);
  });

  it("budget stops at the cap and closes on a call with no known cost", async () => {
    const dir = mkdtempSync(join(tmpdir(), "really-"));
    const ledger = join(dir, "spend.jsonl");
    const priced = budget(
      fake("f", () => ({ destructive: 0.1, impact: "none" }), { costUsd: 0.6 }),
      1,
      ledger,
    );
    await decide(priced, risks, {});
    await decide(priced, risks, {});
    expect(spentUsd(ledger)).toBeCloseTo(1.2);
    await expect(decide(priced, risks, {})).rejects.toMatchObject({
      code: "SpendCap",
    });

    const unpriced = makeModel("unpriced", async (d, input) => ({
      ...(await fake("f", () => ({}))(d, input)),
      costUsd: undefined,
    }));
    const otherLedger = join(dir, "other.jsonl");
    await expect(
      decide(budget(unpriced, 1, otherLedger), risks, {}),
    ).rejects.toMatchObject({ code: "SpendCap" });
    expect(spentUsd(otherLedger)).toBe(1);
  });

  it("lab rejects a case line with no id", async () => {
    const dir = mkdtempSync(join(tmpdir(), "really-"));
    writeFileSync(join(dir, "c.jsonl"), '{"input":{},"expected":1}\n');
    await expect(
      labRun({
        patterns: [
          {
            name: "p",
            cases: "c",
            models: ["cloudflare/clef-flash"],
            run: async () => ({ costUsd: 0, latencyMs: 0 }),
            correct: () => true,
          },
        ],
        casesDir: dir,
        fixturesDir: dir,
        mode: "replay",
      }),
    ).rejects.toMatchObject({ code: "InvalidRecord" });
  });

  it("budget calls nothing when a ledger line is unreadable", async () => {
    const ledger = join(mkdtempSync(join(tmpdir(), "really-")), "spend.jsonl");
    writeFileSync(
      ledger,
      '{"at":"x","model":"m","costUsd":0.1}\n{"costUsd":"0"}\n',
    );
    let called = false;
    const watched = makeModel("watched", async (d, input) => {
      called = true;
      return fake("f", () => ({}))(d, input);
    });
    await expect(
      decide(budget(watched, 5, ledger), risks, {}),
    ).rejects.toMatchObject({ code: "InvalidRecord" });
    expect(called).toBe(false);
  });
});

describe("atomic", () => {
  it("makes one probability per criterion", () => {
    const style = atomic("style@1", {
      passive: "passive voice",
      hedge: "hedges",
    });
    expect(Object.values(style.questions).map((q) => q._tag)).toEqual([
      "Probability",
      "Probability",
    ]);
  });
});
