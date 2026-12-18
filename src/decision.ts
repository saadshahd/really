import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Question } from "./question.ts";

/**
 * A named, versioned set of questions about one input. Every question in a
 * decision goes to the provider in one call.
 */
export interface Decision<
  Input = unknown,
  Qs extends Record<string, Question> = Record<string, Question>,
> {
  readonly _tag: "Decision";
  /** Stable name with a version, such as "permission-gate@1". Logs and fixtures key on it. */
  readonly name: string;
  readonly input: StandardSchemaV1<unknown, Input> | undefined;
  readonly questions: Qs;
}

export const decision = <
  const Qs extends Record<string, Question>,
  Schema extends StandardSchemaV1 | undefined = undefined,
>(options: {
  readonly name: string;
  /** Any Standard Schema (Zod, Valibot, ArkType, Effect Schema). Checked before each call. */
  readonly input?: Schema;
  readonly questions: Qs;
}): Decision<
  Schema extends StandardSchemaV1
    ? StandardSchemaV1.InferOutput<Schema>
    : unknown,
  Qs
> => {
  if (Object.keys(options.questions).length === 0) {
    throw new Error(`decision "${options.name}": give at least one question`);
  }
  return {
    _tag: "Decision",
    name: options.name,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the return type names the schema's output through a conditional type the compiler cannot resolve here.
    input: options.input as StandardSchemaV1<unknown, never> | undefined,
    questions: options.questions,
  };
};
