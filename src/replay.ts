import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Answer } from "./answer.ts";
import type { Decision } from "./decision.ts";
import { ReallyError } from "./errors.ts";
import { makeModel } from "./model.ts";
import type { Model } from "./model.ts";
import type { Json } from "./question.ts";

/** One recorded call: the answer, keyed by model, questions and input. */
interface Recorded {
  readonly key: string;
  readonly answer: Answer;
}

const keyOf = (id: string, decision: Decision, input: Json) =>
  createHash("sha256")
    .update(
      [id, JSON.stringify(decision.questions), JSON.stringify(input)].join(
        "\n",
      ),
    )
    .digest("hex")
    .slice(0, 32);

const read = (path: string): Map<string, Answer> =>
  new Map(
    existsSync(path)
      ? readFileSync(path, "utf8")
          .split("\n")
          .filter((line) => line.trim() !== "")
          .map((line) => {
            const recorded = JSON.parse(line) as Recorded;
            return [recorded.key, recorded.answer] as const;
          })
      : [],
  );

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
      JSON.stringify({ key, answer } satisfies Recorded) + "\n",
    );
    recorded.set(key, answer);
    return answer;
  });
};
