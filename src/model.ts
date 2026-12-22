import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as EffectDecision from "effect/ai/Decision";
import * as DecisionModel from "effect/ai/DecisionModel";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import {
  CloudflareClient,
  CloudflareDecisionModel,
} from "@effect/ai-cloudflare";
import { OpenAiClient, OpenAiDecisionModel } from "@effect/ai-openai";
import {
  OpenRouterClient,
  OpenRouterDecisionModel,
} from "@effect/ai-openrouter";
import { TypeSafeClient, TypeSafeDecisionModel } from "@effect/ai-typesafe";
import type { Answer } from "./answer.ts";
import type { Decision } from "./decision.ts";
import { ReallyError } from "./errors.ts";
import { costOf } from "./prices.ts";
import { holdToken } from "./token.ts";
import type { TokenHelper } from "./token.ts";
import type {
  Json,
  LocateOdds,
  Odds,
  Question,
  Unanswered,
} from "./question.ts";

/**
 * A model answers a decision about one input. Each provider is one;
 * cascade, jury, replay, batch and permute take models and return one.
 */
export interface Model {
  (decision: Decision, input: Json, options?: CallOptions): Promise<Answer>;
  /** Provider id such as "cloudflare/clef-flash", or the wrapper around one such as "cascade(a,b)". */
  readonly id: string;
}

/** Per-call options a Model honours. */
export interface CallOptions {
  /** Aborts the call: the provider request is cancelled and the call rejects. */
  readonly signal?: AbortSignal;
}

/** Builds a Model from its id and its function. */
export const makeModel = (
  id: string,
  decide: (
    decision: Decision,
    input: Json,
    options?: CallOptions,
  ) => Promise<Answer>,
): Model => Object.assign(decide, { id });

/** A secret, or a function that returns one on each call, for tokens that expire. */
export type Secret = string | (() => string | Promise<string>);

/**
 * Where a provider's calls go and how they authenticate. Each field falls back to the
 * provider's environment variables, then to the provider's own URL.
 */
export interface Endpoint {
  /** Base URL the provider's paths are appended to; else <VENDOR>_BASE_URL. */
  readonly baseURL?: string;
  /** Sent as a Bearer token; else the provider's key variable. Needed only at the provider's own URL. */
  readonly apiKey?: Secret;
  /** Sent on every call, after the key, so an Authorization header here replaces it. */
  readonly headers?: Readonly<Record<string, Secret>>;
  /**
   * A command that prints a token, sent after the headers. It runs again once the token's
   * lifetime ends, and once more when the server answers 401.
   */
  readonly tokenHelper?: TokenHelper;
}

/** Auth comes only from `transformClient`, so no client gets a key of its own. */
type ClientLayer = (options: {
  readonly apiUrl: string | undefined;
  readonly transformClient: (
    client: HttpClient.HttpClient,
  ) => HttpClient.HttpClient;
}) => Layer.Layer<DecisionModel.DecisionModel, never, HttpClient.HttpClient>;

interface Vendor {
  readonly baseEnv: string;
  readonly keyEnv: string;
  /** A provider with its own URL needs a key there; one without (clm) never does. */
  readonly ownUrl: boolean;
  readonly apiUrl?: (base: string | undefined) => string;
  readonly layer: (name: string) => ClientLayer;
}

const clmApiUrl = (raw: string | undefined): string => {
  const base = (raw ?? "http://127.0.0.1:8700").replace(/\/+$/, "");
  return base.endsWith("/v1") ? base : `${base}/v1`;
};

const typeSafeLayer =
  (name: string): ClientLayer =>
  (options) =>
    TypeSafeDecisionModel.layer({ model: name }).pipe(
      Layer.provide(TypeSafeClient.layer(options)),
    );

const vendors: Readonly<Record<string, Vendor>> = {
  typesafe: {
    baseEnv: "TYPESAFE_BASE_URL",
    keyEnv: "TYPESAFE_API_KEY",
    ownUrl: true,
    layer: typeSafeLayer,
  },
  clm: {
    baseEnv: "CLM_BASE_URL",
    keyEnv: "CLM_API_KEY",
    ownUrl: false,
    apiUrl: clmApiUrl,
    layer: typeSafeLayer,
  },
  cloudflare: {
    baseEnv: "CLOUDFLARE_BASE_URL",
    keyEnv: "CLOUDFLARE_API_TOKEN",
    ownUrl: true,
    layer: (name) => (options) =>
      CloudflareDecisionModel.layer({ model: name }).pipe(
        Layer.provide(
          CloudflareClient.layer({
            ...options,
            accountId: Redacted.value(required("CLOUDFLARE_ACCOUNT_ID")),
            apiKey: Redacted.make(""),
          }),
        ),
      ),
  },
  openrouter: {
    baseEnv: "OPENROUTER_BASE_URL",
    keyEnv: "OPENROUTER_API_KEY",
    ownUrl: true,
    layer: (name) => (options) =>
      OpenRouterDecisionModel.layer({ model: name }).pipe(
        Layer.provide(OpenRouterClient.layer(options)),
      ),
  },
  openai: {
    baseEnv: "OPENAI_BASE_URL",
    keyEnv: "OPENAI_API_KEY",
    ownUrl: true,
    layer: (name) => (options) =>
      OpenAiDecisionModel.layer({ model: name }).pipe(
        Layer.provide(OpenAiClient.layer(options)),
      ),
  },
};

const fromEnv = (name: string): string | undefined => {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
};

const required = (name: string): Redacted.Redacted<string> => {
  const value = fromEnv(name);
  if (value === undefined) {
    throw new ReallyError("UnknownProvider", `set ${name} for a live call`);
  }
  return Redacted.make(value);
};

/** A secret's failure is a defect, so it reaches the caller as this ReallyError. */
const reveal = (id: string, secret: Secret) =>
  Effect.promise(async () => {
    if (typeof secret === "string") {
      return secret;
    }
    try {
      return await secret();
    } catch (error) {
      throw new ReallyError(
        "Provider",
        `${id}: a secret function failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });

const checkedBaseURL = (id: string, raw: string | undefined) => {
  if (raw === undefined) {
    return undefined;
  }
  const url = URL.parse(raw);
  if (url === null) {
    throw new ReallyError("InvalidInput", `${id}: baseURL is no URL: ${raw}`);
  }
  if (url.search !== "" || url.hash !== "") {
    throw new ReallyError(
      "InvalidInput",
      `${id}: baseURL must hold no query or fragment, since paths are appended to it: ${url.origin}${url.pathname}`,
    );
  }
  return raw.replace(/\/+$/, "");
};

/** The client has already turned a non-2xx reply into this error, so a 401 arrives as a failure. */
const isUnauthorized = (error: HttpClientError.HttpClientError): boolean =>
  error.reason._tag === "StatusCodeError" &&
  error.reason.response.status === 401;

const layerOf = (
  id: string,
  endpoint: Endpoint,
): Layer.Layer<DecisionModel.DecisionModel> => {
  const [prefix = "", ...rest] = id.split("/");
  const vendor = vendors[prefix];
  if (vendor === undefined) {
    throw new ReallyError(
      "UnknownProvider",
      `unknown model "${id}"; use typesafe/, cloudflare/, openrouter/, openai/ or clm/`,
    );
  }
  const base = checkedBaseURL(id, endpoint.baseURL ?? fromEnv(vendor.baseEnv));
  const apiUrl = vendor.apiUrl ? vendor.apiUrl(base) : base;
  const key: Secret | undefined = endpoint.apiKey ?? fromEnv(vendor.keyEnv);
  if (key === undefined && vendor.ownUrl && base === undefined) {
    required(vendor.keyEnv);
  }
  const headers = Object.entries(endpoint.headers ?? {});
  const helper = endpoint.tokenHelper;
  if (
    helper !== undefined &&
    !(helper.command !== "" && helper.lifetimeMs > 0)
  ) {
    throw new ReallyError(
      "InvalidInput",
      `${id}: tokenHelper needs a command and a lifetimeMs above 0`,
    );
  }
  const held = helper === undefined ? undefined : holdToken(helper);
  const transformClient = (client: HttpClient.HttpClient) => {
    const signed = client.pipe(
      HttpClient.mapRequestEffect((request) =>
        Effect.gen(function* () {
          let next =
            key === undefined
              ? HttpClientRequest.removeHeader(request, "authorization")
              : HttpClientRequest.bearerToken(request, yield* reveal(id, key));
          for (const [name, value] of headers) {
            next = HttpClientRequest.setHeader(
              next,
              name,
              yield* reveal(id, value),
            );
          }
          if (helper !== undefined && held !== undefined) {
            const token = yield* reveal(id, held.get);
            next = HttpClientRequest.setHeader(
              next,
              helper.header ?? "authorization",
              `${helper.prefix ?? (helper.header === undefined ? "Bearer " : "")}${token}`,
            );
          }
          return next;
        }),
      ),
    );
    return held === undefined
      ? signed
      : signed.pipe(
          HttpClient.transform((response, request) =>
            Effect.catchIf(response, isUnauthorized, () =>
              Effect.suspend(() => {
                held.drop();
                return signed.execute(request);
              }),
            ),
          ),
        );
  };
  return vendor
    .layer(rest.join("/"))({
      apiUrl,
      transformClient,
    })
    .pipe(Layer.provide(FetchHttpClient.layer));
};

const definitions = new WeakMap<
  Decision,
  EffectDecision.Definition<
    typeof Schema.Json,
    Record<string, EffectDecision.Any>
  >
>();
const definitionOf = (decision: Decision) => {
  let definition = definitions.get(decision);
  if (definition === undefined) {
    definition = EffectDecision.make({
      input: Schema.Json,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Effect types a Locate image as a key of the input schema; Schema.Json has none, so really names it by string.
      decisions: decision.questions as Record<
        string,
        | EffectDecision.Classify<string>
        | EffectDecision.Rate<string>
        | EffectDecision.Probability
        | EffectDecision.Locate<never>
      >,
    });
    definitions.set(decision, definition);
  }
  return definition;
};

/**
 * A live provider: "typesafe/jev-latest", "cloudflare/clef", "cloudflare/clef-flash",
 * "openrouter/<model>" (text only), "openai/<model>" or "clm/<model>" (local/self-hosted,
 * defaulting to http://127.0.0.1:8700). The id picks the protocol and the price; the
 * endpoint picks where calls go and how they authenticate. Reads the environment at the
 * first call. Each hosted call costs money.
 */
export const model = (id: string, endpoint: Endpoint = {}): Model => {
  let layer: Layer.Layer<DecisionModel.DecisionModel> | undefined;
  return makeModel(id, async (decision, input, options) => {
    layer ??= layerOf(id, endpoint);
    const started = performance.now();
    const exit = await Effect.runPromiseExit(
      DecisionModel.decideSettled(definitionOf(decision), { input }).pipe(
        Effect.provide(layer),
      ),
      { signal: options?.signal },
    );
    const latencyMs = Math.round(performance.now() - started);
    if (Exit.isFailure(exit)) {
      const error = Cause.squash(exit.cause);
      throw error instanceof ReallyError
        ? error
        : new ReallyError(
            "Provider",
            `${id}: ${error instanceof Error ? error.message : String(error)}`,
          );
    }
    const response = exit.value;
    const odds = Object.fromEntries(
      Object.entries(response.outcomes).map(([key, outcome]) => [
        key,
        Result.isSuccess(outcome)
          ? outcome.success
          : {
              unanswered: outcome.failure.reason,
              description: outcome.failure.description,
            },
      ]),
    );
    const reported = (response.metadata as { openrouter?: { cost?: number } })
      .openrouter?.cost;
    return {
      decision: decision.name,
      model: id,
      input,
      odds,
      usage: response.usage,
      costUsd: costOf(id, response.usage, reported),
      latencyMs,
    };
  });
};

/** What a fake answers per question: P(true), a label or level, or a box. */
export type FakeAnswer = number | string | LocateOdds;

const fakeOdds = (question: Question, value: FakeAnswer): Odds => {
  switch (question._tag) {
    case "Probability":
      return { probability: Number(value) };
    case "Classify": {
      const probabilities = Object.fromEntries(
        Object.keys(question.criteria).map((label) => [
          label,
          label === value ? 1 : 0,
        ]),
      );
      return { label: String(value), probabilities };
    }
    case "Rate": {
      const rating = question.criteria.findIndex(
        (level) => level.label === value,
      );
      const probabilities = Object.fromEntries(
        question.criteria.map((level, i) => [
          level.label,
          i === rating ? 1 : 0,
        ]),
      );
      return { rating, label: String(value), probabilities };
    }
    case "Locate":
      if (typeof value !== "object") {
        throw new Error(`fake: a Locate question needs a box, not ${value}`);
      }
      return value;
  }
};

/** A model that answers from a function, for tests and examples. It costs nothing and calls no network. */
export const fake = (
  name: string,
  answer: (
    input: Json,
    questions: Readonly<Record<string, Question>>,
  ) => Readonly<Record<string, FakeAnswer | undefined>>,
  spent: { readonly latencyMs?: number; readonly costUsd?: number } = {},
): Model =>
  makeModel(`fake/${name}`, async (decision, input) => {
    const given = answer(input, decision.questions);
    const odds = Object.fromEntries(
      Object.entries(decision.questions).map(
        ([key, question]): [string, Odds | Unanswered] => {
          const value = given[key];
          return [
            key,
            value === undefined
              ? {
                  unanswered: "Missing",
                  description: `fake/${name} gave no answer`,
                }
              : fakeOdds(question, value),
          ];
        },
      ),
    );
    return {
      decision: decision.name,
      model: `fake/${name}`,
      input,
      odds,
      usage: {},
      costUsd: spent.costUsd ?? 0,
      latencyMs: spent.latencyMs ?? 0,
    };
  });
