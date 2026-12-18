import type { Answer } from "./answer.ts";
import type { Decision } from "./decision.ts";
import { ReallyError } from "./errors.ts";
import type { Model } from "./model.ts";
import type { Json, Question } from "./question.ts";

/**
 * Ask a model one decision about one input. The only function that calls a
 * provider: helpers and patterns all go through it. Checks the input against
 * the decision's Standard Schema first and rejects with InvalidInput.
 */
export const decide = async <I, Qs extends Record<string, Question>>(
  model: Model,
  decision: Decision<I, Qs>,
  input: I,
): Promise<Answer<Qs>> => {
  if (decision.input === undefined) {
    return (await model(decision, input as Json)) as Answer<Qs>;
  }
  const result = await decision.input["~standard"].validate(input);
  if (result.issues !== undefined) {
    throw new ReallyError(
      "InvalidInput",
      `${decision.name}: ${result.issues.map((issue) => issue.message).join("; ")}`,
    );
  }
  return (await model(decision, result.value as Json)) as Answer<Qs>;
};
