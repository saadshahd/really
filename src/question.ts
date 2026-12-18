/**
 * Questions a decision asks about one input. Each maps to one Effect
 * `Decision` kind; the shapes here are plain data so callers never touch Effect.
 */
export type Json =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json };

/** Instructions or a description: a string, or JSON the provider reads. */
export type Description =
  string | ReadonlyArray<Json> | { readonly [key: string]: Json };

export interface Classify<Label extends string = string> {
  readonly _tag: "Classify";
  readonly instructions: Description;
  readonly criteria: { readonly [L in Label]: Description | null };
}

export interface Rate<Level extends string = string> {
  readonly _tag: "Rate";
  readonly instructions: Description;
  readonly criteria: ReadonlyArray<{
    readonly label: Level;
    readonly description: Description;
  }>;
}

export interface Probability {
  readonly _tag: "Probability";
  readonly instructions: Description;
  readonly criteria?:
    { readonly false: Description; readonly true: Description } | undefined;
}

export interface Locate {
  readonly _tag: "Locate";
  readonly image: string;
  readonly instructions: string;
}

export type Question = Classify | Rate | Probability | Locate;

export interface ClassifyOdds<Label extends string = string> {
  readonly label: Label;
  readonly probabilities: { readonly [L in Label]: number };
  readonly confidence?: number | undefined;
}

export interface RateOdds<Level extends string = string> {
  /** Probability-weighted position on the scale, in [0, levels - 1]. */
  readonly rating: number;
  readonly label: Level;
  readonly probabilities: { readonly [L in Level]: number };
  readonly confidence?: number | undefined;
}

export interface ProbabilityOdds {
  readonly probability: number;
}

export interface LocateOdds {
  /** Edges as fractions of the image size, from the top-left corner. */
  readonly box: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly confidence?: number | undefined;
}

/** What a provider answered for one question: odds per outcome, or a box. */
export type Odds<Q extends Question = Question> =
  Q extends Classify<infer L>
    ? ClassifyOdds<L>
    : Q extends Rate<infer L>
      ? RateOdds<L>
      : Q extends Probability
        ? ProbabilityOdds
        : Q extends Locate
          ? LocateOdds
          : never;

/** Why a provider left one question unanswered. */
export interface Unanswered {
  readonly unanswered: "Missing" | "Refused" | "NoDistribution" | "Invalid";
  readonly description: string;
}

export type OddsOf<Qs extends Record<string, Question>> = {
  readonly [K in keyof Qs]: Odds<Qs[K]> | Unanswered;
};

/** One label out of a set. At least two labels. */
export const classify = <const Label extends string>(
  instructions: Description,
  criteria: { readonly [L in Label]: Description | null },
): Classify<Label> => {
  if (Object.keys(criteria).length < 2) {
    throw new Error("classify: give at least two labels");
  }
  return { _tag: "Classify", instructions, criteria };
};

/** A point on an ordered scale, lowest level first. A string level is its own description. */
export const scale = <const Level extends string>(
  instructions: Description,
  levels: ReadonlyArray<
    Level | { readonly label: Level; readonly description: Description }
  >,
): Rate<Level> => {
  const criteria = levels.map((level) =>
    typeof level === "string" ? { label: level, description: level } : level,
  );
  if (criteria.length < 2) {
    throw new Error("scale: give at least two levels");
  }
  if (new Set(criteria.map((level) => level.label)).size !== criteria.length) {
    throw new Error("scale: levels must differ");
  }
  return { _tag: "Rate", instructions, criteria };
};

/** How likely a statement about the input holds; the answer is P(true). */
export const probability = (
  instructions: Description,
  criteria?: { readonly false: Description; readonly true: Description },
): Probability => ({ _tag: "Probability", instructions, criteria });

/** A box around one target in an image field, named by its path such as "screen". */
export const locate = (image: string, instructions: string): Locate => ({
  _tag: "Locate",
  image,
  instructions,
});

export const isUnanswered = (answer: unknown): answer is Unanswered =>
  typeof answer === "object" && answer !== null && "unanswered" in answer;
