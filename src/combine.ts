import { addCosts } from "./answer.ts";
import type { Answer } from "./answer.ts";
import { decision as makeDecision } from "./decision.ts";
import type { Decision } from "./decision.ts";
import { makeModel } from "./model.ts";
import type { Model } from "./model.ts";
import { isUnanswered } from "./question.ts";
import type { Json, Classify, Odds, Question, Unanswered } from "./question.ts";

const mean = (values: ReadonlyArray<number>) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Odds averaged over several answers to one question; a box comes from the first answer that has one. */
const meanOdds = (
  list: ReadonlyArray<Odds | Unanswered>,
): Odds | Unanswered => {
  const answered = list.filter((odds): odds is Odds => !isUnanswered(odds));
  if (answered.length === 0) {
    return list[0];
  }
  const first = answered[0];
  if ("probability" in first) {
    return {
      probability: mean(
        answered.flatMap((odds) =>
          "probability" in odds ? [odds.probability] : [],
        ),
      ),
    };
  }
  if (!("probabilities" in first)) {
    return first;
  }
  const labels = Object.keys(first.probabilities);
  const probabilities = Object.fromEntries(
    labels.map((label) => [
      label,
      mean(
        answered.map((odds) =>
          "probabilities" in odds ? (odds.probabilities[label] ?? 0) : 0,
        ),
      ),
    ]),
  );
  const label = labels.reduce((best, next) =>
    probabilities[next] > probabilities[best] ? next : best,
  );
  return "rating" in first
    ? {
        label,
        probabilities,
        rating: labels.reduce(
          (sum, level, i) => sum + i * probabilities[level],
          0,
        ),
      }
    : { label, probabilities };
};

/** One answer from several to the same decision: odds averaged, costs added, latency of the slowest. */
const pool = (id: string, answers: ReadonlyArray<Answer>): Answer => ({
  ...answers[0],
  model: id,
  odds: Object.fromEntries(
    Object.keys(answers[0].odds).map((key) => [
      key,
      meanOdds(answers.map((answer) => answer.odds[key])),
    ]),
  ),
  costUsd: addCosts(answers.map((answer) => answer.costUsd)),
  latencyMs: Math.max(...answers.map((answer) => answer.latencyMs)),
});

/** Top odds of one question: how sure the answer is. Unanswered counts as not sure. */
const sureness = (odds: Odds | Unanswered): number => {
  if (isUnanswered(odds)) {
    return 0;
  }
  if ("probability" in odds) {
    return Math.max(odds.probability, 1 - odds.probability);
  }
  if ("probabilities" in odds) {
    return Math.max(...Object.values<number>(odds.probabilities));
  }
  return odds.confidence ?? 1;
};

/**
 * Ask the cheapest model first; while any question's top odds stay under
 * `sure`, ask the next. Costs and latency add up over the stages asked.
 */
export const cascade = (
  models: ReadonlyArray<Model>,
  options: { readonly sure?: number } = {},
): Model => {
  const sure = options.sure ?? 0.8;
  return makeModel(
    `cascade(${models.map((m) => m.id).join(",")})`,
    async (decision, input, options) => {
      const asked: Array<Answer> = [];
      for (const model of models) {
        const answer = await model(decision, input, options);
        asked.push(answer);
        if (
          Object.values(answer.odds).every((odds) => sureness(odds) >= sure)
        ) {
          break;
        }
      }
      const last = asked.at(-1);
      if (last === undefined) {
        throw new Error("cascade: give at least one model");
      }
      return {
        ...last,
        costUsd: addCosts(asked.map((answer) => answer.costUsd)),
        latencyMs: asked.reduce((sum, answer) => sum + answer.latencyMs, 0),
      };
    },
  );
};

/** Ask every model at once and average their odds: agreement shows as confidence. */
export const jury = (models: ReadonlyArray<Model>): Model => {
  const id = `jury(${models.map((m) => m.id).join(",")})`;
  return makeModel(id, async (decision, input, options) =>
    pool(
      id,
      await Promise.all(models.map((model) => model(decision, input, options))),
    ),
  );
};

/**
 * Ask each classify question with its labels in `orders` rotated orders and
 * average the odds, so the answer cannot lean on label order. Costs `orders` calls.
 */
export const permute = (model: Model, orders = 2): Model =>
  makeModel(model.id, async (decision, input, options) => {
    const questions = decision.questions;
    if (
      !Object.values(questions).some((question) => question._tag === "Classify")
    ) {
      return model(decision, input, options);
    }
    const rotated = (k: number): Decision =>
      makeDecision({
        name: decision.name,
        questions: Object.fromEntries<Question>(
          Object.entries(questions).map(([key, question]) => {
            if (question._tag !== "Classify") {
              return [key, question];
            }
            const entries = Object.entries(question.criteria);
            const shift = Math.floor((k * entries.length) / orders);
            const criteria = Object.fromEntries([
              ...entries.slice(shift),
              ...entries.slice(0, shift),
            ]);
            return [key, { ...question, criteria } satisfies Classify];
          }),
        ),
      });
    const answers = await Promise.all(
      Array.from({ length: orders }, (_, k) => model(rotated(k), input, options)),
    );
    return {
      ...pool(model.id, answers),
      latencyMs: Math.max(...answers.map((answer) => answer.latencyMs)),
    };
  });

/**
 * Merge decisions asked about the same input in the same tick into one call,
 * then split the answer back. Each part gets an equal share of the cost.
 */
export const batch = (model: Model): Model => {
  type Waiting = {
    readonly decision: Decision;
    readonly resolve: (answer: Answer) => void;
    readonly reject: (error: unknown) => void;
  };
  /** Calls waiting on one input, keyed by its JSON text. */
  const queues = new Map<
    string,
    { readonly input: Json; readonly waiting: Array<Waiting> }
  >();
  const flush = async (key: string) => {
    const queued = queues.get(key);
    if (queued === undefined) {
      return;
    }
    queues.delete(key);
    const { input, waiting } = queued;
    if (waiting.length === 1) {
      model(waiting[0].decision, input).then(
        waiting[0].resolve,
        waiting[0].reject,
      );
      return;
    }
    const merged = makeDecision({
      name: waiting.map((part) => part.decision.name).join("+"),
      questions: Object.fromEntries(
        waiting.flatMap((part, i) =>
          Object.entries(part.decision.questions).map(([q, question]) => [
            `q${i}_${q}`,
            question,
          ]),
        ),
      ),
    });
    try {
      const answer = await model(merged, input);
      waiting.forEach((part, i) =>
        part.resolve({
          ...answer,
          decision: part.decision.name,
          odds: Object.fromEntries(
            Object.keys(part.decision.questions).map((q) => [
              q,
              answer.odds[`q${i}_${q}`],
            ]),
          ),
          costUsd:
            answer.costUsd === undefined
              ? undefined
              : answer.costUsd / waiting.length,
        }),
      );
    } catch (error) {
      waiting.forEach((part) => part.reject(error));
    }
  };
  return makeModel(
    model.id,
    (decision, input) =>
      new Promise<Answer>((resolve, reject) => {
        const key = JSON.stringify(input);
        let queued = queues.get(key);
        if (queued === undefined) {
          queued = { input, waiting: [] };
          queues.set(key, queued);
          setTimeout(() => void flush(key), 0);
        }
        queued.waiting.push({ decision, resolve, reject });
      }),
  );
};
