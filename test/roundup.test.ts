import { describe, expect, it } from "vitest";
import { doorTurns } from "../lab/door-turns.ts";
import { noteEntries, quietNote, triage } from "../lab/roundup.ts";
import { fake } from "../src/index.ts";

const wrap = (note: string) =>
  JSON.stringify({
    type: "user",
    timestamp: "2026-12-18T03:00:00.000Z",
    origin: { kind: "peer" },
    message: {
      content: `Another Claude session sent a message:\n<cross-session-message from="uds:/x/rupd" from-name="rupd" from-mode="auto">\n${note}\n</cross-session-message>\n\nThis came from another Claude session.`,
    },
  });
const reply = (id: string, at: string, content: ReadonlyArray<object>) =>
  JSON.stringify({
    type: "assistant",
    timestamp: at,
    message: {
      id,
      model: "claude-opus-5-5",
      content,
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: 100_000,
        output_tokens: 50,
      },
    },
  });

const working =
  "[digest] [1 updates kept back]\nBuild It is working (roundup://agent/41?project=p)\n  last: starting\n  open todos: 0";
const finished =
  "[wake]\nBuild It is idle (roundup://agent/41?project=p)\n  last: All five changes are in and the checks pass.";

describe("door turns", () => {
  const transcript = [
    wrap(working),
    reply("m1", "2026-12-18T03:00:02.000Z", [
      { type: "text", text: "Still working." },
    ]),
    wrap(finished),
    reply("m2", "2026-12-18T03:00:05.000Z", [
      {
        type: "tool_use",
        name: "mcp__roundup__agent_check_report",
        input: { id: "41" },
      },
    ]),
    reply("m2", "2026-12-18T03:00:06.000Z", [
      { type: "text", text: "Checked." },
    ]),
    JSON.stringify({ type: "user", message: { content: "next prompt" } }),
    wrap("Fix the build on branch x.\n\nDone when: it is green."),
    reply("m3", "2026-12-18T03:01:00.000Z", [{ type: "text", text: "On it." }]),
  ].join("\n");
  const turns = doorTurns(transcript, "proj", "s1");

  it("keeps each turn rupd's notes started, and no order to a child", () => {
    expect(turns.map((turn) => turn.notes)).toEqual([[working], [finished]]);
  });

  it("marks a turn acted when an acting call names a child of its notes", () => {
    expect(turns.map((turn) => [turn.acted, turn.actedOnNote])).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it("prices each API call once at Opus 5.5 list prices", () => {
    expect(turns[0]?.costUsd).toBeCloseTo(
      (10 * 4 + 100_000 * 0.2 + 50 * 20) / 1e6,
    );
    expect(turns[1]?.ms).toBe(6000);
  });
});

describe("door triage", () => {
  it("reads each child of a note", () => {
    expect(noteEntries(finished)).toEqual([
      {
        name: "Build It",
        kind: "idle",
        last: "All five changes are in and the checks pass.",
      },
    ]);
  });

  it("holds a digest of working children with no new words, by rule", async () => {
    expect(quietNote(working)).toBe(true);
    const never = fake("never", () => {
      throw new Error("the rule should answer");
    });
    expect((await triage(never, [working])).by).toBe("rule");
  });

  it("asks the model for the rest, and wakes when unsure", async () => {
    const need = (p: number) => fake("need", () => ({ act_now: p }));
    expect((await triage(need(0.05), [finished])).outcome).toBe("hold");
    expect((await triage(need(0.5), [finished])).outcome).toBe("wake");
    expect((await triage(need(0.9), [working, finished])).outcome).toBe("wake");
  });
});
