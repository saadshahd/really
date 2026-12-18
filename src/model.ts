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
import type {
  Json,
  LocateOdds,
  Odds,
  Question,
  Unanswered,
} from "./question.ts";

/**
 * A model answers a decision about one input. Each provider is one;
 * cascade, jury, budget, replay, batch and permute take models and return one.
 */
export interface Model {
  (decision: Decision, input: Json): Promise<Answer>;
  /** Provider id such as "cloudflare/clef-flash", or the wrapper around one such as "cascade(a,b)". */
  readonly id: string;
}

/** Builds a Model from its id and its function. */
export const makeModel = (
  id: string,
  decide: (decision: Decision, input: Json) => Promise<Answer>,
): Model => Object.assign(decide, { id });

const env = (name: string): Redacted.Redacted<string> => {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new ReallyError("UnknownProvider", `set ${name} for a live call`);
  }
  return Redacted.make(value);
};

const optionalEnv = (name: string): Redacted.Redacted<string> | undefined => {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : Redacted.make(value);
};

const clmApiUrl = (raw = process.env.CLM_BASE_URL): string => {
  const base = (raw && raw !== "" ? raw : "http://127.0.0.1:8700").replace(
    /\/+$/,
    "",
  );
  return base.endsWith("/v1") ? base : `${base}/v1`;
};

const layerOf = (id: string): Layer.Layer<DecisionModel.DecisionModel> => {
  const [vendor, ...rest] = id.split("/");
  const name = rest.join("/");
  const http = FetchHttpClient.layer;
  switch (vendor) {
    case "typesafe":
      return TypeSafeDecisionModel.layer({ model: name }).pipe(
        Layer.provide(
          TypeSafeClient.layer({ apiKey: env("TYPESAFE_API_KEY") }),
        ),
        Layer.provide(http),
      );
    case "clm":
      return TypeSafeDecisionModel.layer({ model: name }).pipe(
        Layer.provide(
          TypeSafeClient.layer({
            apiUrl: clmApiUrl(),
            apiKey: optionalEnv("CLM_API_KEY"),
          }),
        ),
        Layer.provide(http),
      );
    case "cloudflare":
      return CloudflareDecisionModel.layer({
        model: name,
      }).pipe(
        Layer.provide(
          CloudflareClient.layer({
            accountId: Redacted.value(env("CLOUDFLARE_ACCOUNT_ID")),
            apiKey: env("CLOUDFLARE_API_TOKEN"),
          }),
        ),
        Layer.provide(http),
      );
    case "openrouter":
      return OpenRouterDecisionModel.layer({ model: name }).pipe(
        Layer.provide(
          OpenRouterClient.layer({ apiKey: env("OPENROUTER_API_KEY") }),
        ),
        Layer.provide(http),
      );
    case "openai":
      return OpenAiDecisionModel.layer({
        model: name,
      }).pipe(
        Layer.provide(OpenAiClient.layer({ apiKey: env("OPENAI_API_KEY") })),
        Layer.provide(http),
      );
    default:
      throw new ReallyError(
        "UnknownProvider",
        `unknown model "${id}"; use typesafe/, cloudflare/, openrouter/, openai/ or clm/`,
      );
  }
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
 * uses CLM_BASE_URL defaulting to http://127.0.0.1:8700 and optional CLM_API_KEY).
 * Reads its key from the environment at the first call. Each hosted call costs money:
 * wrap it in budget().
 */
export const model = (id: string): Model => {
  let layer: Layer.Layer<DecisionModel.DecisionModel> | undefined;
  return makeModel(id, async (decision, input) => {
    layer ??= layerOf(id);
    const started = performance.now();
    const exit = await Effect.runPromiseExit(
      DecisionModel.decideSettled(definitionOf(decision), { input }).pipe(
        Effect.provide(layer),
      ),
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
