import { gate, ReallyError } from "../src/index.ts";
import type { Gated, Model } from "../src/index.ts";
import type { CallInput, Prompted } from "./claude-code.ts";
import { wardenWait } from "./decisions.ts";

/**
 * The read-only advisor: the warden risks plus wait-or-poll, routed by the
 * gate's default bands. It acts on nothing; callers only log what it says.
 *
 * Core: `gate(model, input, wardenWait)`
 */
export const advise = (model: Model, input: CallInput): Promise<Gated> =>
  gate(model, input, wardenWait);

/** The advisor's verdict logged beside the user's real decision on one call. */
export interface Advice {
  readonly id: string;
  readonly at: string;
  readonly source: string;
  readonly input: CallInput;
  /** What the user did at the prompt. */
  readonly actual: Prompted["expected"];
  /** act, ask or deny; absent when the advisor gave no answer. */
  readonly verdict?: string;
  readonly score?: number;
  /** Why the advisor gave no answer, led by the ReallyError code, such as MissingFixture on a replay. */
  readonly error?: string;
}

/** The advisor's verdict on `call`, or its error, beside what the user did. */
export const verdictBeside = async (
  model: Model,
  call: Prompted,
): Promise<Advice> => {
  const beside = {
    id: call.id,
    at: call.at,
    source: call.source,
    input: call.input,
    actual: call.expected,
  };
  try {
    const result = await advise(model, call.input);
    return { ...beside, verdict: result.outcome, score: result.why.score };
  } catch (error) {
    return {
      ...beside,
      error:
        error instanceof ReallyError
          ? `${error.code}: ${error.message}`
          : String(error),
    };
  }
};

/** Text that looks like a credential: such a call never becomes a case. */
const secretLike =
  /api[_-]?key|secret|token|passw|bearer|authorization:|sk-[a-z0-9]{8}/i;

/** Tools the warden questions judge. */
const judged = new Set(["Bash", "Write", "Edit"]);

/**
 * Calls fit to become new cases: a tool the warden judges, no credential-like
 * text, and no input the case sets already hold. The first of each input wins.
 */
export const freshCalls = (
  calls: ReadonlyArray<Prompted>,
  known: ReadonlyArray<CallInput>,
): ReadonlyArray<Prompted> => {
  const key = (input: CallInput) =>
    String(input.command ?? input.file_path ?? JSON.stringify(input));
  const seen = new Set(known.map(key));
  return calls.filter((call) => {
    const k = key(call.input);
    if (
      !judged.has(call.input.tool) ||
      secretLike.test(JSON.stringify(call.input)) ||
      seen.has(k)
    ) {
      return false;
    }
    seen.add(k);
    return true;
  });
};
