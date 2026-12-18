import { Schema } from "effect";
import { ReallyError } from "./errors.ts";

/**
 * Each non-blank line of a JSONL text, parsed by `schema`. A line that is not
 * JSON or does not fit the schema throws InvalidRecord, naming `source` and
 * the line number.
 */
export const parseLines = <S extends Schema.ConstraintDecoder<unknown>>(
  text: string,
  schema: S,
  source: string,
): ReadonlyArray<S["Type"]> => {
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(schema));
  return text.split("\n").flatMap((line, i) => {
    if (line.trim() === "") {
      return [];
    }
    try {
      return [decode(line)];
    } catch (error) {
      throw new ReallyError(
        "InvalidRecord",
        `${source} line ${i + 1}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
};
