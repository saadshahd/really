import type { Answer } from "./answer.ts";
import type { Decision } from "./decision.ts";
import { ReallyError } from "./errors.ts";
import type { CallOptions, Model } from "./model.ts";
import type { Json, Question } from "./question.ts";

/**
 * Ask a model one decision about one input. The only function that calls a
 * provider: moves and patterns all go through it. Checks the input against
 * the decision's Standard Schema first and rejects with InvalidInput. An
 * aborted `options.signal` cancels the provider request and rejects.
 */
export const decide = async <I, Qs extends Record<string, Question>>(
  model: Model,
  decision: Decision<I, Qs>,
  input: I,
  options?: CallOptions,
): Promise<Answer<Qs>> => {
  const checked = await checkedInput(decision, input);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the input reaches the provider as JSON, and a Model answers the questions it got; the compiler follows neither.
  return (await model(decision, checked as Json, options)) as Answer<Qs>;
};

/** The input after the decision's Standard Schema; throws InvalidInput on its issues. */
const checkedInput = async <I>(
  decision: Decision<I, Record<string, Question>>,
  input: I,
): Promise<I> => {
  if (decision.input === undefined) {
    return input;
  }
  const result = await decision.input["~standard"].validate(input);
  if (result.issues !== undefined) {
    throw new ReallyError(
      "InvalidInput",
      `${decision.name}: ${result.issues.map((issue) => issue.message).join("; ")}`,
    );
  }
  return result.value;
};
