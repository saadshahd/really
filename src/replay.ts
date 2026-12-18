import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import type { Answer } from "./answer.ts";
import type { Decision } from "./decision.ts";
import { ReallyError } from "./errors.ts";
import { parseLines } from "./jsonl.ts";
import { makeModel } from "./model.ts";
import type { Model } from "./model.ts";
import type { Json } from "./question.ts";

const Probabilities = Schema.Record(Schema.String, Schema.Number);
const Confidence = Schema.optional(Schema.Number);

/**
 * Odds or Unanswered for one question. Rate comes before Classify: a struct
 * drops the keys it does not name, so Classify would drop a Rate's rating.
 */
const OddsRecord = Schema.Union([
  Schema.Struct({
    rating: Schema.Number,
    label: Schema.String,
    probabilities: Probabilities,
    confidence: Confidence,
  }),
  Schema.Struct({
    label: Schema.String,
    probabilities: Probabilities,
    confidence: Confidence,
  }),
  Schema.Struct({ probability: Schema.Number }),
  Schema.Struct({
    box: Schema.Struct({
      left: Schema.Number,
      top: Schema.Number,
      right: Schema.Number,
      bottom: Schema.Number,
    }),
    confidence: Confidence,
  }),
  Schema.Struct({
    unanswered: Schema.Literals([
      "Missing",
      "Refused",
      "NoDistribution",
      "Invalid",
    ]),
    description: Schema.String,
  }),
]);

/** An Answer as JSON holds it; JSON drops an undefined costUsd, so a missing one reads back as undefined. */
const AnswerRecord: Schema.Codec<Answer, unknown> = Schema.Struct({
  decision: Schema.String,
  model: Schema.String,
  input: Schema.Json,
  odds: Schema.Record(Schema.String, OddsRecord),
  usage: Schema.Struct({
    inputTokens: Schema.optional(Schema.Number),
    outputTokens: Schema.optional(Schema.Number),
  }),
  costUsd: Schema.UndefinedOr(Schema.Number).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(undefined)),
  ),
  latencyMs: Schema.Number,
});

/** One recorded line: the answer, keyed by model, questions and input. */
const Recorded = Schema.Struct({ key: Schema.String, answer: AnswerRecord });

const keyOf = (id: string, decision: Decision, input: Json) =>
  createHash("sha256")
    .update(
      [id, JSON.stringify(decision.questions), JSON.stringify(input)].join(
        "\n",
      ),
    )
    .digest("hex")
    .slice(0, 32);

/** The recordings in `path`; a line it cannot read throws InvalidRecord. */
const read = (path: string): Map<string, Answer> =>
  new Map(
    existsSync(path)
      ? parseLines(readFileSync(path, "utf8"), Recorded, path).map(
          ({ key, answer }) => [key, answer] as const,
        )
      : [],
  );

/** Every answer recorded under `dir`, whatever the model; an unreadable line throws InvalidRecord. */
export const recorded = (dir: string): ReadonlyArray<Answer> =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => [...read(join(dir, name)).values()]);

/**
 * Record once, replay free. In "replay" mode a call answers from
 * `<dir>/<model id>.jsonl` and rejects with MissingFixture when no call matches;
 * the answer keeps the cost and latency recorded live. In "record" mode a miss
 * calls the model and appends its answer. A recording holds answers only:
 * no URL, header or key reaches it.
 */
export const replay = (
  model: Model,
  dir: string,
  mode: "replay" | "record" = "replay",
): Model => {
  const path = join(dir, model.id.replaceAll("/", "__") + ".jsonl");
  let recorded: Map<string, Answer> | undefined;
  return makeModel(model.id, async (decision, input) => {
    recorded ??= read(path);
    const key = keyOf(model.id, decision, input);
    const hit = recorded.get(key);
    if (hit !== undefined) {
      return hit;
    }
    if (mode === "replay") {
      throw new ReallyError(
        "MissingFixture",
        `${decision.name}: no recorded call ${key} in ${path} for input ${JSON.stringify(input).slice(0, 80)}`,
      );
    }
    const answer = await model(decision, input);
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      path,
      JSON.stringify({ key, answer } satisfies typeof Recorded.Type) + "\n",
    );
    recorded.set(key, answer);
    return answer;
  });
};
