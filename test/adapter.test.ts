import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { budget, spentUsd } from "../lab/budget.ts";
import { atomic, decide, model, open, replay } from "../src/index.ts";

// One TypeSafe-shaped response, served by a stubbed fetch through the real
// @effect/ai-typesafe adapter, recorded, then replayed with the network gone.
const body = {
  model: "jev-latest",
  answers: { hedge: { type: "noul", noul: 0.7 } },
  usage: { input_tokens: 100, output_tokens: 0 },
};
const style = atomic("adapter-style@1", { hedge: "The text hedges" });
const serve = () =>
  vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("typesafe adapter", () => {
  it("records an answer with its cost, then replays it with no network or key", async () => {
    const dir = mkdtempSync(join(tmpdir(), "really-"));
    const ledger = join(dir, "spend.jsonl");
    vi.stubEnv("TYPESAFE_API_KEY", "test-key");
    vi.stubGlobal("fetch", serve());

    const recorded = await decide(
      replay(budget(model("typesafe/jev-latest"), 0.01, ledger), dir, "record"),
      style,
      {
        text: "it seems fine",
      },
    );
    expect(recorded.odds.hedge).toEqual({ probability: 0.7 });
    expect(recorded.costUsd).toBeCloseTo((100 * 0.042) / 1e6, 12);
    expect(spentUsd(ledger)).toBeCloseTo(recorded.costUsd!, 12);
    expect(
      readFileSync(join(dir, "typesafe__jev-latest.jsonl"), "utf8"),
    ).not.toContain("test-key");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network used during replay");
      }),
    );
    vi.unstubAllEnvs();
    const replayed = await decide(
      open("typesafe/jev-latest", { from: "replay", dir }),
      style,
      { text: "it seems fine" },
    );
    expect(replayed).toEqual(recorded);
  });

  it("calls nothing once the budget is spent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "really-"));
    vi.stubEnv("TYPESAFE_API_KEY", "test-key");
    const fetch = serve();
    vi.stubGlobal("fetch", fetch);
    await expect(
      decide(
        budget(model("typesafe/jev-latest"), 0, join(dir, "spend.jsonl")),
        style,
        { text: "x" },
      ),
    ).rejects.toMatchObject({ name: "SpendCap" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("openai adapter", () => {
  it("answers through the real adapter from a docs-shaped response (wiring only)", async () => {
    const { body: shaped } = JSON.parse(
      readFileSync("test/fixtures/openai-docs-shaped.json", "utf8"),
    );
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(shaped), {
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    const answer = await decide(model("openai/gpt-6-luna"), style, {
      text: "it seems fine",
    });
    expect(answer.odds.hedge).toEqual({ probability: 0.7 });
    expect(answer.costUsd).toBeCloseTo((100 * 0.1 + 4 * 0.5) / 1e6, 12);
  });
});
