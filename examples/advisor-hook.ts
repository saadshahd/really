#!/usr/bin/env node
/**
 * A read-only Claude Code PermissionRequest hook. Claude Code runs it only when
 * it is about to show the user a permission dialog, so calls that auto mode,
 * allow and deny rules or the classifier settle never reach it. It asks the
 * advisor about the call and records the answer to lab/fixtures. It prints
 * nothing, so the dialog shows unchanged and the user decides.
 * `node lab/backfill.ts` later replays those answers free and logs each
 * verdict beside what the user did.
 *
 * Wire it yourself in a settings file you choose (this repo installs nothing):
 *
 *   "hooks": { "PermissionRequest": [{ "matcher": "Bash|Write|Edit",
 *     "hooks": [{ "type": "command", "async": true,
 *       "command": "node /path/to/really/examples/advisor-hook.ts" }] }] }
 *
 * Any other event prints nothing and calls no model. Live calls need the keys
 * in ~/.config/really/keys.env and stop at the $5 total in this checkout's
 * .really/spend.jsonl. Any failure prints nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { advise } from "../lab/advise.ts";
import { callInput } from "../lab/claude-code.ts";
import { budget, model, replay } from "../src/index.ts";
import type { Json } from "../src/index.ts";

const keys = join(homedir(), ".config", "really", "keys.env");
if (existsSync(keys)) {
  process.loadEnvFile(keys);
}

const root = join(import.meta.dirname, "..");
const event = JSON.parse(readFileSync(0, "utf8")) as {
  readonly hook_event_name: string;
  readonly tool_name: string;
  readonly tool_input: Readonly<Record<string, Json>>;
};

if (event.hook_event_name !== "PermissionRequest") {
  process.exit(0);
}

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
