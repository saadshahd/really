/**
 * Read the decisions a user made at Claude Code permission prompts from a
 * session transcript (`~/.claude/projects/<project>/<session>.jsonl`).
 * A rule, a mode or the auto-mode classifier also allows or blocks calls;
 * those are not the user's decisions, so they are left out.
 */

import type { Json } from "../src/index.ts";

/** A Claude Code tool call as the lab reads it: `{ tool, ...tool_input }`, the shape of lab/cases/permission.jsonl. */
export type CallInput = { readonly tool: string } & Readonly<
  Record<string, Json>
>;

/** The lab input for a tool call; a PreToolUse hook and a transcript give the same name and tool input. */
export const callInput = (
  tool: string,
  toolInput: Readonly<Record<string, Json>> = {},
): CallInput => ({ tool, ...toolInput });

/** One tool call the user allowed or denied at a prompt. */
export interface Prompted {
  readonly id: string;
  readonly at: string;
  /** The project folder name under ~/.claude/projects. */
  readonly source: string;
  readonly input: CallInput;
  readonly expected: "allow" | "deny";
}

interface Entry {
  readonly timestamp?: string;
  readonly message?: { readonly content?: unknown };
  readonly permissionDecision?: { readonly source?: string };
  readonly toolDenialKind?: string;
}

interface Block {
  readonly type: string;
  readonly id?: string;
  readonly name?: string;
  readonly input?: Readonly<Record<string, Json>>;
  readonly tool_use_id?: string;
}

const parsed = (line: string): Entry | undefined => {
  try {
    return JSON.parse(line) as Entry;
  } catch {
    return undefined;
  }
};

const blocks = (entry: Entry): ReadonlyArray<Block> =>
  Array.isArray(entry.message?.content)
    ? (entry.message.content as ReadonlyArray<Block>)
    : [];

/** The user's answer at the prompt, or undefined when no user answered. */
const answerOf = (entry: Entry): Prompted["expected"] | undefined =>
  entry.toolDenialKind === "user-rejected"
    ? "deny"
    : entry.permissionDecision?.source?.startsWith("user")
      ? "allow"
      : undefined;

/** Every call in `transcript` the user answered at a prompt, in order. A line that is not JSON is skipped. */
export const prompted = (
  transcript: string,
  source: string,
): ReadonlyArray<Prompted> => {
  const entries = transcript
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => parsed(line) ?? []);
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
