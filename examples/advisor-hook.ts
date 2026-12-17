#!/usr/bin/env node
/**
 * A read-only Claude Code PreToolUse hook: it asks the advisor about each
 * Bash, Write or Edit call and records the answer to lab/fixtures. It prints
 * nothing, so Claude Code shows its normal prompt and the user decides.
 * `node lab/backfill.ts` later replays those answers free and logs each
 * verdict beside what the user did.
 *
 * Wire it yourself in a settings file you choose (this repo installs nothing):
 *
 *   "hooks": { "PreToolUse": [{ "matcher": "Bash|Write|Edit",
 *     "hooks": [{ "type": "command", "command": "node /path/to/really/examples/advisor-hook.ts" }] }] }
 *
 * Live calls need the keys in ~/.config/really/keys.env and stop at the $5
 * total in this checkout's .really/spend.jsonl. Any failure prints nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { advise } from "../lab/advise.ts";
import { callInput } from "../lab/claude-code.ts";
import { budget, model, replay } from "../src/index.ts";

const keys = join(homedir(), ".config", "really", "keys.env");
if (existsSync(keys)) process.loadEnvFile(keys);

const root = join(import.meta.dirname, "..");
const event = JSON.parse(readFileSync(0, "utf8")) as {
  readonly tool_name: string;
  readonly tool_input: Readonly<Record<string, unknown>>;
};

try {
  const ledger = join(root, ".really", "spend.jsonl");
  const advisor = replay(
    budget(model("typesafe/jev-latest"), 5, ledger),
    join(root, "lab", "fixtures"),
    "record",
  );
  await advise(advisor, callInput(event.tool_name, event.tool_input));
} catch {
  // Print nothing: the advisor never changes what Claude Code does.
}
