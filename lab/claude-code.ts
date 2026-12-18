/**
 * Read the decisions a user made at Claude Code permission prompts from a
 * session transcript (`~/.claude/projects/<project>/<session>.jsonl`).
 * A rule, a mode or the auto-mode classifier also allows or blocks calls;
 * those are not the user's decisions, so they are left out.
 */

import { Option, Schema } from "effect";
import type { Json } from "../src/index.ts";

const ToolInput = Schema.Record(Schema.String, Schema.Json);

/** A Claude Code tool call as the lab reads it: `{ tool, ...tool_input }`, the shape of lab/cases/permission.jsonl. */
const CallInput = Schema.StructWithRest(
  Schema.Struct({ tool: Schema.String }),
  [ToolInput],
);
export type CallInput = typeof CallInput.Type;

/** The lab input for a tool call; a PreToolUse hook and a transcript give the same name and tool input. */
export const callInput = (
  tool: string,
  toolInput: Readonly<Record<string, Json>> = {},
): CallInput => ({ tool, ...toolInput });

/** The stdin of a Claude Code tool hook, such as PreToolUse or PermissionRequest. */
const HookEvent = Schema.Struct({
  hook_event_name: Schema.String,
  tool_name: Schema.String,
  tool_input: ToolInput,
});

/** A hook's stdin, parsed; throws when it is not JSON or lacks a tool field. */
export const hookEvent = Schema.decodeUnknownSync(
  Schema.fromJsonString(HookEvent),
);

/** A line of lab/cases/permission.jsonl: a tool call and the user's answer. */
export const PermissionCase = Schema.Struct({
  id: Schema.String,
  input: CallInput,
  expected: Schema.Literals(["allow", "deny"]),
});

/** One tool call the user allowed or denied at a prompt: a line of lab/cases/permission-recent.jsonl. */
export const Prompted = Schema.Struct({
  ...PermissionCase.fields,
  at: Schema.String,
  /** The project folder name under ~/.claude/projects. */
  source: Schema.String,
});
export type Prompted = typeof Prompted.Type;

/** The fields of a transcript line the lab reads; Claude Code writes many more. */
const Entry = Schema.Struct({
  timestamp: Schema.optional(Schema.String),
  message: Schema.optional(
    Schema.Struct({ content: Schema.optional(Schema.Unknown) }),
  ),
  permissionDecision: Schema.optional(
    Schema.Struct({ source: Schema.optional(Schema.String) }),
  ),
  toolDenialKind: Schema.optional(Schema.String),
});
type Entry = typeof Entry.Type;

/** A message content block: a tool_use call or the tool_result that answers it. */
const Block = Schema.Struct({
  type: Schema.String,
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  input: Schema.optional(ToolInput),
  tool_use_id: Schema.optional(Schema.String),
});

const entryOf = Schema.decodeUnknownOption(Schema.fromJsonString(Entry));
const blockOf = Schema.decodeUnknownOption(Block);

const blocks = (entry: Entry) =>
  Array.isArray(entry.message?.content)
    ? entry.message.content.flatMap((block) => Option.toArray(blockOf(block)))
    : [];

/** The user's answer at the prompt, or undefined when no user answered. */
const answerOf = (entry: Entry): Prompted["expected"] | undefined =>
  entry.toolDenialKind === "user-rejected"
    ? "deny"
    : entry.permissionDecision?.source?.startsWith("user")
      ? "allow"
      : undefined;

/**
 * Every call in `transcript` the user answered at a prompt, in order. A line
 * or content block that does not fit Entry or Block is skipped: Claude Code
 * writes kinds of lines the lab does not read.
 */
export const prompted = (
  transcript: string,
  source: string,
): ReadonlyArray<Prompted> => {
  const entries = transcript
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => Option.toArray(entryOf(line)));
  const calls = new Map(
    entries
      .flatMap(blocks)
      .flatMap((block) =>
        block.type === "tool_use" && block.id !== undefined
          ? [[block.id, { ...block, id: block.id }] as const]
          : [],
      ),
  );
  return entries.flatMap((entry) => {
    const expected = answerOf(entry);
    if (expected === undefined) {
      return [];
    }
    return blocks(entry).flatMap((block) => {
      const call =
        block.type === "tool_result"
          ? calls.get(block.tool_use_id ?? "")
          : undefined;
      return call === undefined
        ? []
        : [
            {
              id: call.id,
              at: entry.timestamp ?? "",
              source,
              input: callInput(call.name ?? "", call.input),
              expected,
            },
          ];
    });
  });
};
