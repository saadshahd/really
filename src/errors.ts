export type ReallyErrorCode =
  | "InvalidInput"
  | "InvalidRecord"
  | "Unanswered"
  | "MissingFixture"
  | "SpendCap"
  | "UnknownProvider"
  | "Provider";

/** The one error `really` throws. `code` says which rule failed. */
export class ReallyError extends Error {
  override readonly name = "ReallyError";
  readonly code: ReallyErrorCode;
  constructor(code: ReallyErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
