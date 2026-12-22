import { afterEach, describe, expect, it, vi } from "vitest";
import { decide, decision, model, probability } from "../src/index.ts";
import { closeStubs, respondJson, startStub } from "./stub.ts";

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeStubs();
});

const asks = decision({
  name: "asks@1",
  questions: { asks: probability("The message asks the reader to act") },
});

const noul = { asks: { type: "noul", noul: 0.8 } };
const usage = { input_tokens: 10, output_tokens: 0 };

interface Vendor {
  readonly id: string;
  readonly keyEnv: string;
  readonly baseEnv: string;
  readonly path: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly body: unknown;
}

const vendors: ReadonlyArray<Vendor> = [
  {
    id: "typesafe/jev-latest",
    keyEnv: "TYPESAFE_API_KEY",
    baseEnv: "TYPESAFE_BASE_URL",
    path: "/systemone",
    body: { model: "jev-latest", answers: noul, usage },
  },
  {
    id: "openai/gpt-test",
    keyEnv: "OPENAI_API_KEY",
    baseEnv: "OPENAI_BASE_URL",
    path: "/decisions",
    body: {
      model: "gpt-test",
      answers: [{ name: "asks", type: "predicate", probability: 0.8 }],
      usage,
    },
  },
  {
    id: "openrouter/vendor/model-test",
    keyEnv: "OPENROUTER_API_KEY",
    baseEnv: "OPENROUTER_BASE_URL",
    path: "/alpha/decisions",
    body: { id: "gen-1", model: "vendor/model-test", answers: noul, usage },
  },
  {
    id: "cloudflare/clef",
    keyEnv: "CLOUDFLARE_API_TOKEN",
    baseEnv: "CLOUDFLARE_BASE_URL",
    path: "/accounts/acct-1/ai/run/@cf/cloudflare/clef",
    env: { CLOUDFLARE_ACCOUNT_ID: "acct-1" },
    body: {
      success: true,
      result: { model: "clef", answers: noul, usage },
      errors: [],
      messages: [],
    },
  },
];

const stubFor = (vendor: Vendor) =>
  startStub((_req, res) => respondJson(res, 200, vendor.body));

const clearEnv = (vendor: Vendor) => {
  vi.stubEnv(vendor.keyEnv, "");
  vi.stubEnv(vendor.baseEnv, "");
  for (const [name, value] of Object.entries(vendor.env ?? {})) {
    vi.stubEnv(name, value);
  }
};

describe.each(vendors)("$id with an endpoint", (vendor) => {
  it("sends calls to the baseURL with the key and extra headers", async () => {
    clearEnv(vendor);
    const stub = await stubFor(vendor);
    const answer = await decide(
      model(vendor.id, {
        baseURL: `${stub.baseUrl}/proxy/v1/`,
        apiKey: "key-1",
        headers: { "x-team": "team-a" },
      }),
      asks,
      { text: "can you review this today?" },
    );
    expect(answer.odds.asks).toEqual({ probability: 0.8 });
    const [request] = stub.requests;
    const prefix = vendor.id.startsWith("openrouter/") ? "/proxy" : "/proxy/v1";
    expect(request?.url).toBe(`${prefix}${vendor.path}`);
    expect(request?.authorization).toBe("Bearer key-1");
    expect(request?.headers["x-team"]).toBe("team-a");
  });

  it("reads the baseURL and key from the environment", async () => {
    clearEnv(vendor);
    const stub = await stubFor(vendor);
    vi.stubEnv(vendor.baseEnv, `${stub.baseUrl}/v1`);
    vi.stubEnv(vendor.keyEnv, "env-key");
    await decide(model(vendor.id), asks, { text: "fyi" });
    expect(stub.requests[0]?.authorization).toBe("Bearer env-key");
  });

  it("sends no Authorization header to a baseURL given no key", async () => {
    clearEnv(vendor);
    const stub = await stubFor(vendor);
    await decide(model(vendor.id, { baseURL: `${stub.baseUrl}/v1` }), asks, {
      text: "fyi",
    });
    expect(stub.requests[0]?.authorization).toBeUndefined();
  });

  it("needs a key at the vendor's own URL", async () => {
    clearEnv(vendor);
    await expect(decide(model(vendor.id), asks, { text: "fyi" })).rejects
      .toMatchObject({
        code: "UnknownProvider",
        message: `set ${vendor.keyEnv} for a live call`,
      });
  });
});

describe("endpoint secrets and headers", () => {
  const openai = vendors[1];

  it("runs a key function on every call, so a fresh token reaches each", async () => {
    clearEnv(openai);
    const stub = await stubFor(openai);
    let calls = 0;
    const live = model(openai.id, {
      baseURL: stub.baseUrl,
      apiKey: async () => `token-${++calls}`,
    });
    await decide(live, asks, { text: "one" });
    await decide(live, asks, { text: "two" });
    expect(stub.requests.map((r) => r.authorization)).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ]);
  });

  it("lets an Authorization header replace the key", async () => {
    clearEnv(openai);
    const stub = await stubFor(openai);
    await decide(
      model(openai.id, {
        baseURL: stub.baseUrl,
        apiKey: "key-1",
        headers: { authorization: () => "Basic abc" },
      }),
      asks,
      { text: "fyi" },
    );
    expect(stub.requests[0]?.authorization).toBe("Basic abc");
  });

  it("fails loud when a secret function throws", async () => {
    clearEnv(openai);
    const stub = await stubFor(openai);
    const live = model(openai.id, {
      baseURL: stub.baseUrl,
      apiKey: () => {
        throw new Error("login expired");
      },
    });
    await expect(decide(live, asks, { text: "fyi" })).rejects.toMatchObject({
      code: "Provider",
      message: "openai/gpt-test: a secret function failed: login expired",
    });
    expect(stub.requests).toHaveLength(0);
  });

  it.each(["http://127.0.0.1:1/v1?key=1", "http://127.0.0.1:1/v1#x", "not a url"])(
    "rejects the baseURL %s",
    async (baseURL) => {
      clearEnv(openai);
      await expect(
        decide(model(openai.id, { baseURL }), asks, { text: "fyi" }),
      ).rejects.toMatchObject({ code: "InvalidInput" });
    },
  );
});

describe("decide with a signal", () => {
  const openai = vendors[1];
  it("rejects when the signal aborts while the provider hangs", async () => {
    clearEnv(openai);
    const stub = await startStub(() => undefined);
    const live = model(openai.id, {
      baseURL: `${stub.baseUrl}/v1`,
      apiKey: "key-1",
    });
    const started = performance.now();
    await expect(
      decide(live, asks, { text: "fyi" }, { signal: AbortSignal.timeout(200) }),
    ).rejects.toBeDefined();
    expect(performance.now() - started).toBeLessThan(3000);
    expect(stub.requests).toHaveLength(1);
  });
});
