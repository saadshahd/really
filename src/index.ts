/**
 * really: declare agent decisions in code and run them on decision models.
 * Plain Promise API; Effect stays inside.
 */
export { type Answer, type Spent } from "./answer.ts";
export { batch, cascade, jury, permute } from "./combine.ts";
export { decide } from "./decide.ts";
export { decision, type Decision } from "./decision.ts";
export { ReallyError, type ReallyErrorCode } from "./errors.ts";
export { fit, type Fitted } from "./fit.ts";
export {
  check,
  type Checked,
  type Criteria,
  find,
  type Found,
  gate,
  type Gated,
  pick,
  type Picked,
  rank,
  type Ranked,
  rate,
  type Rated,
  watch,
} from "./moves.ts";
export { formatRows, type LabPattern, type LabRow, labRun } from "./lab.ts";
export {
  type Endpoint,
  fake,
  type FakeAnswer,
  makeModel,
  type CallOptions,
  type Model,
  model,
  type Secret,
} from "./model.ts";
export { open, type Source } from "./open.ts";
export { atomic, trainingRows } from "./patterns.ts";
export { costOf, prices, pricesSeen } from "./prices.ts";
export {
  classify,
  type Classify,
  type ClassifyOdds,
  isUnanswered,
  type Json,
  locate,
  type Locate,
  type LocateOdds,
  type Odds,
  type OddsOf,
  probability,
  type Probability,
  type ProbabilityOdds,
  type Question,
  scale,
  type Rate,
  type RateOdds,
  type Unanswered,
} from "./question.ts";
export { replay } from "./replay.ts";
export type { TokenHelper } from "./token.ts";
export { type Bands, route, score, type Trace } from "./route.ts";
