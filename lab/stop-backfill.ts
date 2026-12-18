#!/usr/bin/env node
/**
 * Backfill: draw stop-texts cases from the last messages of roundup child
 * Agents in the user's Claude Code transcripts into lab/local/cases/stop-texts.jsonl,
 * rewritten each run. It reads transcripts only.
 *
 * Labels follow the two plainest rules of roundup's stop judge
 * (crates/agents/src/stop_judge.rs): `asks` when the closing paragraph's last
 * line that is not a list item ends with a question mark; `reports` when
 * the closing paragraph names finished work, asks nothing and addresses no
 * one. Messages the rules leave unclear, end in a card block, or hold
 * credential-like text are left out.
 *
 *   node lab/stop-backfill.ts [--projects ~/.claude/projects]
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Option, Schema } from "effect";
import { local } from "./local.ts";
import { sample, stopText } from "./roundup.ts";

const { values } = parseArgs({
  options: {
    projects: {
      type: "string",
      default: join(homedir(), ".claude", "projects"),
    },
  },
});

/** Folders of Agents roundup started in a Worktree. */
const childFolder =
  /roundup-worktrees-agent|roundup-app-worktrees|roundup-forks-dev-worktrees/;

const Entry = Schema.Struct({
  type: Schema.String,
  message: Schema.optional(
    Schema.Struct({
      stop_reason: Schema.optional(Schema.NullOr(Schema.String)),
      content: Schema.optional(Schema.Unknown),
    }),
  ),
});
const TextBlock = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String,
});
const entryOf = Schema.decodeUnknownOption(Schema.fromJsonString(Entry));
const textOf = Schema.decodeUnknownOption(TextBlock);

/** The text of each message that ended a turn. */
const stops = (transcript: string): ReadonlyArray<string> =>
  transcript.split("\n").flatMap((line) => {
    const entry = Option.getOrUndefined(entryOf(line));
    const content = entry?.message?.content;
    if (
      entry?.type !== "assistant" ||
      entry.message?.stop_reason !== "end_turn" ||
      !Array.isArray(content)
    ) {
      return [];
    }
    const text = content
      .flatMap((block) => Option.toArray(textOf(block)))
      .map((block) => block.text)
      .join("\n")
      .trim();
    return text === "" ? [] : [text];
  });

const done =
  /\b(done|complete|completed|finished|merged|pushed|fixed|implemented|passes|passed|green|shipped|landed)\b/i;
const addresses =
  /\b(you|your|please|let me know|which|options?|prefer|whether|confirm|decide|choose|approve|input|blocked)\b/i;
const secret =
  /(api[_-]?key|secret|password|token)\s*[:=]|sk-[A-Za-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY/i;

/** `asks`, `reports` or undefined when the two rules leave it unclear. */
const label = (text: string): "asks" | "reports" | undefined => {
  if (text.trimEnd().endsWith("```") || secret.test(text)) {
    return undefined;
  }
  const closing =
    text
      .trim()
      .split(/\n\s*\n/)
      .at(-1) ?? "";
  const lines = closing
    .split("\n")
    .filter((line) => !/^\s*([-*]|\d+\.)\s/.test(line));
  if ((lines.at(-1) ?? "").trim().endsWith("?")) {
    return "asks";
  }
  return !closing.includes("?") &&
    done.test(closing) &&
    !addresses.test(closing)
    ? "reports"
    : undefined;
};

const labelled = readdirSync(values.projects, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && childFolder.test(entry.name))
  .flatMap(({ name: project }) =>
    readdirSync(join(values.projects, project))
      .filter((name) => name.endsWith(".jsonl"))
      .flatMap((name) =>
        stops(readFileSync(join(values.projects, project, name), "utf8")).map(
          (text, i) => ({
            id: `${name.slice(0, 8)}:${String(i)}`,
            text,
            expected: label(text),
          }),
        ),
      ),
  );
const perLabel = 60;
const cases = (["asks", "reports"] as const).flatMap((expected) =>
  sample(
    [
      ...new Map(
        labelled
          .filter((row) => row.expected === expected)
          .map((row) => [row.text, row]),
      ).values(),
    ],
    perLabel,
  ).map((row) => ({ id: row.id, input: stopText(row.text), expected })),
);
mkdirSync(join(local, "cases"), { recursive: true });
writeFileSync(
  join(local, "cases", "stop-texts.jsonl"),
  cases.map((row) => JSON.stringify(row) + "\n").join(""),
);
const count = (expected?: string) =>
  labelled.filter((row) => row.expected === expected).length;
console.log(
  `stops read: ${String(labelled.length)}; asks: ${String(count("asks"))}; reports: ${String(count("reports"))}; unclear: ${String(count())}; cases: ${String(cases.length)}`,
);
