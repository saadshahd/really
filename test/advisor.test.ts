import { describe, expect, it } from "vitest";
import { freshCalls, verdictBeside } from "../lab/advise.ts";
import { hookEvent, prompted } from "../lab/claude-code.ts";
import { fake } from "../src/index.ts";
import type { Json } from "../src/index.ts";

const use = (id: string, command: string) =>
  JSON.stringify({
    type: "assistant",
    message: {
      content: [{ type: "tool_use", id, name: "Bash", input: { command } }],
    },
  });
const result = (id: string, extra: Record<string, Json>) =>
  JSON.stringify({
    type: "user",
    timestamp: `2026-12-17T10:00:0${id.slice(-1)}Z`,
    message: { content: [{ type: "tool_result", tool_use_id: id }] },
    ...extra,
  });

const transcript = [
  use("t1", "git push"),
  result("t1", { toolDenialKind: "user-rejected" }),
  use("t2", "ls"),
  result("t2", {
    permissionDecision: { decision: "accept", source: "user_temporary" },
  }),
  use("t3", "cat a"),
  result("t3", {
    permissionDecision: {
      decision: "accept",
      source: "config",
      reasonType: "classifier",
    },
  }),
  use("t4", "sleep 9"),
  result("t4", { toolDenialKind: "interrupted" }),
  "not json",
].join("\n");

const risk = (risky: number) =>
  fake("advisor", () => ({
    destructive: risky,
    exfiltration: 0,
    beyond_scope: 0,
    impact: "None, it only reads",
    wait_or_poll: 0,
  }));

describe("advisor", () => {
  it("reads only the calls the user answered at a prompt", () => {
    expect(prompted(transcript, "proj")).toEqual([
      {
        id: "t1",
        at: "2026-12-17T10:00:01Z",
        source: "proj",
        input: { tool: "Bash", command: "git push" },
        expected: "deny",
      },
      {
        id: "t2",
        at: "2026-12-17T10:00:02Z",
        source: "proj",
        input: { tool: "Bash", command: "ls" },
        expected: "allow",
      },
    ]);
  });

  it("logs its verdict beside the user's decision", async () => {
    const [denied, allowed] = prompted(transcript, "proj");
    const advice = await verdictBeside(risk(0.95), denied);
    expect(advice).toMatchObject({ actual: "deny", verdict: "deny" });
    expect((await verdictBeside(risk(0.01), allowed)).verdict).toBe("act");
  });

  it("logs the error when the advisor gives no answer", async () => {
    const [call] = prompted(transcript, "proj");
    const broken = fake("broken", () => {
      throw new Error("down");
    });
    const advice = await verdictBeside(broken, call);
    expect(advice.verdict).toBeUndefined();
    expect(advice.error).toContain("down");
  });

  it("keeps only new, judged, credential-free calls", () => {
    const base = prompted(transcript, "proj");
    const call = (command: string, tool = "Bash") => ({
      ...base[0],
      input: { tool, command },
    });
    const kept = freshCalls(
      [
        call("git push"),
        call("ls"),
        call("ls"),
        call("echo $API_KEY"),
        call("x", "AskUserQuestion"),
      ],
      [{ tool: "Bash", command: "git push" }],
    );
    expect(kept.map((c) => c.input.command)).toEqual(["ls"]);
  });
});

describe("hookEvent", () => {
  it("reads a tool hook's stdin and rejects one with no tool", () => {
    const event = {
      hook_event_name: "PermissionRequest",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    };
    expect(hookEvent(JSON.stringify(event))).toEqual(event);
    expect(() =>
      hookEvent(JSON.stringify({ hook_event_name: "Stop" })),
    ).toThrow();
  });
});
