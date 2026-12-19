import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decide, decision, model, probability } from "../src/index.ts";
import { closeStubs, respondJson, startStub } from "./stub.ts";

const asks = decision({
  name: "asks@1",
  questions: { asks: probability("The message asks the reader to act") },
});

const ok = {
  model: "gpt-test",
  answers: [{ name: "asks", type: "predicate", probability: 0.8 }],
  usage: { input_tokens: 10, output_tokens: 0 },
};

let dir = "";

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("OPENAI_BASE_URL", "");
  dir = mkdtempSync(join(tmpdir(), "really-token-"));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
  await closeStubs();
});

/** A helper that prints token-1, token-2, ... and counts its runs in a file. */
const counting = () => {
  const script = join(dir, "helper.mjs");
  const count = join(dir, "runs");
  writeFileSync(count, "0");
  writeFileSync(
    script,
    `import { readFileSync, writeFileSync } from "node:fs";
const n = Number(readFileSync(process.argv[2], "utf8")) + 1;
writeFileSync(process.argv[2], String(n));
console.log("token-" + n);`,
  );
  return {
    command: process.execPath,
    args: [script, count],
    runs: () => Number(readFileSync(count, "utf8")),
  };
};

/** A gateway that accepts only the tokens in `valid`; any other gets 401. */
const gateway = (valid: ReadonlySet<string>) =>
  startStub((req, res) =>
    valid.has(req.authorization ?? "")
      ? respondJson(res, 200, ok)
      : respondJson(res, 401, { error: "expired" }),
  );

describe("a token helper", () => {
  it("sends the helper's token with the fixed headers, run once for calls inside its lifetime", async () => {
    const helper = counting();
    const stub = await gateway(new Set(["Bearer token-1"]));
    const live = model("openai/gpt-test", {
      baseURL: stub.baseUrl,
      headers: { "x-team": "search" },
      tokenHelper: { ...helper, lifetimeMs: 60_000 },
    });
    await decide(live, asks, { text: "one" });
    await decide(live, asks, { text: "two" });
    expect(helper.runs()).toBe(1);
    expect(stub.requests.map((r) => r.authorization)).toEqual([
      "Bearer token-1",
      "Bearer token-1",
    ]);
    expect(stub.requests[0]?.headers["x-team"]).toBe("search");
  });

  it("puts the token raw in a named header", async () => {
    const helper = counting();
    const stub = await startStub((_req, res) => respondJson(res, 200, ok));
    await decide(
      model("openai/gpt-test", {
        baseURL: stub.baseUrl,
        tokenHelper: {
          ...helper,
          lifetimeMs: 60_000,
          header: "x-gateway-token",
        },
      }),
      asks,
      { text: "fyi" },
    );
    expect(stub.requests[0]?.headers["x-gateway-token"]).toBe("token-1");
  });

  it("runs the helper again once the lifetime ends, before the gateway refuses the old token", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const helper = counting();
    const stub = await gateway(new Set(["Bearer token-1", "Bearer token-2"]));
    const live = model("openai/gpt-test", {
      baseURL: stub.baseUrl,
      tokenHelper: { ...helper, lifetimeMs: 1000 },
    });
    await decide(live, asks, { text: "one" });
    vi.advanceTimersByTime(1000);
    await decide(live, asks, { text: "two" });
    expect(helper.runs()).toBe(2);
    expect(stub.requests.map((r) => r.authorization)).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ]);
  });

  it("runs the helper once more on a 401, then succeeds", async () => {
    const helper = counting();
    const stub = await gateway(new Set(["Bearer token-2"]));
    const answer = await decide(
      model("openai/gpt-test", {
        baseURL: stub.baseUrl,
        tokenHelper: { ...helper, lifetimeMs: 60_000 },
      }),
      asks,
      { text: "fyi" },
    );
    expect(answer.odds.asks).toMatchObject({ probability: 0.8 });
    expect(helper.runs()).toBe(2);
    expect(stub.requests.map((r) => r.authorization)).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ]);
  });

  it("gives up after one retry when the gateway still answers 401", async () => {
    const helper = counting();
    const stub = await gateway(new Set());
    await expect(
      decide(
        model("openai/gpt-test", {
          baseURL: stub.baseUrl,
          tokenHelper: { ...helper, lifetimeMs: 60_000 },
        }),
        asks,
        { text: "fyi" },
      ),
    ).rejects.toMatchObject({ code: "Provider" });
    expect(helper.runs()).toBe(2);
    expect(stub.requests).toHaveLength(2);
  });

  it("fails loud, and sends nothing, when the helper exits non-zero", async () => {
    const stub = await gateway(new Set());
    await expect(
      decide(
        model("openai/gpt-test", {
          baseURL: stub.baseUrl,
          tokenHelper: {
            command: process.execPath,
            args: ["-e", "process.exit(3)"],
            lifetimeMs: 60_000,
          },
        }),
        asks,
        { text: "fyi" },
      ),
    ).rejects.toMatchObject({ code: "Provider" });
    expect(stub.requests).toHaveLength(0);
  });

  it("fails loud when the helper prints no token", async () => {
    const stub = await gateway(new Set());
    await expect(
      decide(
        model("openai/gpt-test", {
          baseURL: stub.baseUrl,
          tokenHelper: {
            command: process.execPath,
            args: ["-e", ""],
            lifetimeMs: 60_000,
          },
        }),
        asks,
        { text: "fyi" },
      ),
    ).rejects.toMatchObject({ code: "Provider" });
    expect(stub.requests).toHaveLength(0);
  });

  it.each([0, -5, Number.NaN])(
    "rejects a lifetime of %s",
    async (lifetimeMs) => {
      const stub = await gateway(new Set());
      await expect(
        decide(
          model("openai/gpt-test", {
            baseURL: stub.baseUrl,
            tokenHelper: { command: process.execPath, lifetimeMs },
          }),
          asks,
          { text: "fyi" },
        ),
      ).rejects.toMatchObject({ code: "InvalidInput" });
    },
  );
});
