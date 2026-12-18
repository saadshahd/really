import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classify,
  decide,
  decision,
  locate,
  model,
  probability,
  scale,
} from "../src/index.ts";

interface RecordedRequest {
  readonly url: string | undefined;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

const servers: Array<Server> = [];

const startStub = async (
  handler: (req: RecordedRequest, res: ServerResponse) => void,
): Promise<{ readonly baseUrl: string; readonly requests: Array<RecordedRequest> }> => {
  const requests: Array<RecordedRequest> = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Array<Buffer> = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const recorded: RecordedRequest = {
        url: req.url,
        authorization: req.headers.authorization,
        body: raw === "" ? undefined : JSON.parse(raw),
      };
      requests.push(recorded);
      handler(recorded, res);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("expected TCP address from loopback stub");
  }
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
};

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        }),
    ),
  );
});

const respondJson = (res: ServerResponse, status: number, payload: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
};

const mixedDecision = decision({
  name: "clm-mixed@1",
  questions: {
    risky: probability("The action is risky"),
    verdict: classify("Best action", {
      allow: "Safe to run",
      deny: "Should block",
    }),
    severity: scale("Severity level", [
      { label: "low", description: "Minor" },
      { label: "medium", description: "Moderate" },
      { label: "high", description: "Severe" },
    ]),
  },
});

const clmMixedResponse = {
  model: "clm-latest",
  answers: {
    risky: { type: "noul", noul: 0.72 },
    verdict: {
      type: "choice",
      choice: "allow",
      probabilities: { allow: 0.85, deny: 0.15 },
      confidence: 0.85,
    },
    severity: {
      type: "score",
      score: 1,
      probabilities: { "0": 0.2, "1": 0.7, "2": 0.1 },
      confidence: 0.7,
    },
  },
  usage: { input_tokens: 42, output_tokens: 0 },
};

describe("clm/<model>", () => {
  it("answers probability, classify, and scale questions and reports $0 cost", async () => {
    const stub = await startStub((_req, res) => {
      respondJson(res, 200, clmMixedResponse);
    });
    vi.stubEnv("CLM_BASE_URL", stub.baseUrl);

    const answer = await decide(model("clm/clm-latest"), mixedDecision, {
      command: "ls -la",
    });

    expect(answer.model).toBe("clm/clm-latest");
    expect(answer.costUsd).toBe(0);
    expect(answer.usage).toEqual({ inputTokens: 42, outputTokens: 0 });
    expect(answer.odds.risky).toEqual({ probability: 0.72 });
    expect(answer.odds.verdict).toEqual({
      label: "allow",
      probabilities: { allow: 0.85, deny: 0.15 },
      confidence: 0.85,
    });
    expect(answer.odds.severity).toEqual({
      rating: 1,
      label: "medium",
      probabilities: { low: 0.2, medium: 0.7, high: 0.1 },
      confidence: 0.7,
    });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.url).toBe("/v1/systemone");
  });

  it("normalizes CLM_BASE_URL with an existing /v1 suffix", async () => {
    const stub = await startStub((_req, res) => {
      respondJson(res, 200, clmMixedResponse);
    });
    vi.stubEnv("CLM_BASE_URL", `${stub.baseUrl}/v1/`);

    await decide(model("clm/clm-latest"), mixedDecision, { command: "pwd" });

    expect(stub.requests[0]?.url).toBe("/v1/systemone");
  });

  it("omits the Authorization header when CLM_API_KEY is unset or empty", async () => {
    const stub = await startStub((_req, res) => {
      respondJson(res, 200, clmMixedResponse);
    });
    vi.stubEnv("CLM_BASE_URL", stub.baseUrl);
    vi.stubEnv("CLM_API_KEY", "");

    await decide(model("clm/clm-latest"), mixedDecision, { command: "pwd" });

    expect(stub.requests[0]?.authorization).toBeUndefined();
  });

  it("sends a Bearer Authorization header when CLM_API_KEY is set", async () => {
    const stub = await startStub((_req, res) => {
      respondJson(res, 200, clmMixedResponse);
    });
    vi.stubEnv("CLM_BASE_URL", stub.baseUrl);
    vi.stubEnv("CLM_API_KEY", "local-secret");

    await decide(model("clm/clm-latest"), mixedDecision, { command: "pwd" });

    expect(stub.requests[0]?.authorization).toBe("Bearer local-secret");
  });

  it("propagates HTTP 422 errors on locate questions as ReallyError Provider", async () => {
    const stub = await startStub((_req, res) => {
      respondJson(res, 422, { detail: "box questions are not supported" });
    });
    vi.stubEnv("CLM_BASE_URL", stub.baseUrl);

    const findButton = decision({
      name: "clm-locate@1",
      questions: {
        button: locate("photo", "submit button"),
      },
    });
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    await expect(
      decide(model("clm/clm-latest"), findButton, {
        photo: { dataBase64: pngBase64, format: "png" },
      }),
    ).rejects.toMatchObject({ code: "Provider" });
  });
});
