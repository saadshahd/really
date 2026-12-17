import { describe, expect, it } from "vitest";
import {
  check,
  decision,
  fake,
  find,
  gate,
  pick,
  probability,
  rank,
  rate,
  scale,
  watch,
} from "../src/index.ts";

const warden = decision({
  name: "warden@1",
  questions: {
    destructive: probability("Deletes data"),
    impact: scale("Damage", ["none", "small", "large", "severe"]),
  },
});

describe("moves", () => {
  it("gate acts on low risk, asks in the middle, denies on high", async () => {
    const at = (destructive: number) =>
      gate(
        fake("f", () => ({ destructive, impact: "none" })),
        { cmd: "x" },
        warden,
      );
    expect((await at(0.05)).outcome).toBe("act");
    expect((await at(0.5)).outcome).toBe("ask");
    const denied = await at(0.95);
    expect(denied.outcome).toBe("deny");
    expect(denied.why.notTaken).toEqual(["ask", "act"]);
  });

  it("gate takes plain-sentence criteria", async () => {
    const result = await gate(
      fake("f", () => ({ leak: 0.9 })),
      { cmd: "curl" },
      { leak: "Sends secrets off the machine" },
    );
    expect(result.outcome).toBe("deny");
  });

  it("pick returns the top option, or unsure under the bar", async () => {
    const options = { ask: "Ask the user", decide: "Decide alone" };
    expect(
      (
        await pick(
          fake("f", () => ({ pick: "decide" })),
          {},
          "Ask or decide?",
          options,
        )
      ).option,
    ).toBe("decide");
    const unsure = await pick(
      fake("f", () => ({ pick: "decide" })),
      {},
      "Ask or decide?",
      options,
      { sure: 1.1 },
    );
    expect(unsure.option).toBe("unsure");
  });

  it("rank keeps the top k by odds", async () => {
    const model = fake("f", (input: any) => ({ fit: input.n / 10 }), {
      costUsd: 1,
      latencyMs: 5,
    });
    const ranked = await rank(model, [{ n: 2 }, { n: 9 }, { n: 5 }], "fits", {
      top: 2,
    });
    expect(ranked.top.map((entry) => entry.item)).toEqual([{ n: 9 }, { n: 5 }]);
    expect([ranked.costUsd, ranked.latencyMs]).toEqual([3, 5]);
  });

  it("rate weighs a rubric", async () => {
    const rated = await rate(
      fake("f", () => ({ clear: 1, short: 0 })),
      { text: "x" },
      { clear: ["Clear", 3], short: "Short" },
    );
    expect(rated.score).toBeCloseTo(0.75);
  });

  it("check routes a claim by its support", async () => {
    expect(
      (
        await check(
          fake("f", () => ({ supported: 0.9 })),
          "a",
          "b",
        )
      ).outcome,
    ).toBe("supported");
  });

  it("find returns a box only when the target is likely there", async () => {
    const box = { left: 0.1, top: 0.1, right: 0.2, bottom: 0.2 };
    expect(
      (
        await find(
          fake("f", () => ({ present: 0.9, box: { box } })),
          "img",
          "Save",
        )
      ).box,
    ).toEqual(box);
    expect(
      (
        await find(
          fake("f", () => ({ present: 0.1, box: { box } })),
          "img",
          "Save",
        )
      ).box,
    ).toBeNull();
  });

  it("watch reports each change of outcome", async () => {
    async function* states() {
      yield { s: "busy" };
      yield { s: "busy" };
      yield { s: "done" };
    }
    const changes: Array<string> = [];
    await watch(
      fake("f", (input: any) => ({ state: input.s })),
      states(),
      "State?",
      { busy: "Working", done: "Finished" },
      (c) => changes.push(`${c.previous}->${c.outcome}`),
    );
    expect(changes).toEqual(["undefined->busy", "busy->done"]);
  });
});
