import type { Answer } from "./answer.ts";
import { decision } from "./decision.ts";
import { probability } from "./question.ts";
import type { Probability } from "./question.ts";

/**
 * Atomic questions: one fuzzy judgment split into single-criterion
 * probabilities, asked in one call.
 */
export const atomic = <const Key extends string>(
  name: string,
  criteria: { readonly [K in Key]: string },
) =>
  decision({
    name,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.fromEntries types its keys as string; they are the keys of criteria.
    questions: Object.fromEntries(
      Object.entries<string>(criteria).map(([key, text]) => [
        key,
        probability(text),
      ]),
    ) as { readonly [K in Key]: Probability },
  });

/** Learn: answers from a decision log as JSONL rows a fine-tuning job can read. Calls no service. */
export const trainingRows = (answers: ReadonlyArray<Answer>): string =>
  answers
    .map((answer) =>
      JSON.stringify({
        decision: answer.decision,
        model: answer.model,
        input: answer.input,
        odds: answer.odds,
      }),
    )
    .join("\n");
