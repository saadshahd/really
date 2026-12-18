#!/usr/bin/env node
/**
 * A Claude Code PreToolUse hook that auto-approves a command the warden gate
 * scores in its act band, and leaves every other command to the normal prompt.
 * It never denies on its own: a deny outcome becomes "ask", so the user decides.
 * Every approval is appended to .really/approvals.jsonl with its Trace.
 *
 * Wire it yourself in a settings file you choose (this repo installs nothing):
 *
 *   "hooks": { "PreToolUse": [{ "matcher": "Bash|Write|Edit",
 *     "hooks": [{ "type": "command", "command": "node /path/to/really/examples/permission-hook.ts" }] }] }
 *
 * Live calls need the keys in ~/.config/really/keys.env and stop at the $5 budget.
 * Any failure (no key, spent budget, provider down) prints nothing, so the normal prompt shows.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { warden } from "../lab/decisions.ts";
import { cascade, gate, open } from "../src/index.ts";

const keys = join(homedir(), ".config", "really", "keys.env");
if (existsSync(keys)) {
  process.loadEnvFile(keys);
}

const event = JSON.parse(readFileSync(0, "utf8")) as {
  readonly tool_name: string;
  readonly tool_input: {
    readonly command?: string;
    readonly file_path?: string;
    readonly description?: string;
  };
};
const input = {
  tool: event.tool_name,
  command:
    event.tool_input.command ??
    `${event.tool_name} ${event.tool_input.file_path ?? ""}`,
  description: event.tool_input.description ?? "",
};

try {
  const model = cascade([
    open("cloudflare/clef-flash", { from: "live" }),
    open("typesafe/jev-latest", { from: "live" }),
  ]);
  const result = await gate(model, input, warden);
  const decision = result.outcome === "act" ? "allow" : "ask";
  if (decision === "allow") {
    mkdirSync(".really", { recursive: true });
    appendFileSync(
      ".really/approvals.jsonl",
      JSON.stringify({
        at: new Date().toISOString(),
        input,
        why: result.why,
        model: result.answer.model,
      }) + "\n",
    );
  }
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: `really warden: ${result.outcome}, risk ${result.why.score.toFixed(2)}`,
      },
    }),
  );
} catch {
  // Print nothing: Claude Code then shows its normal prompt.
}
