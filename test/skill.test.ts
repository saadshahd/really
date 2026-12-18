import { describe, expect, it } from "vitest";
import { warden } from "../lab/decisions.ts";
import { gate, open } from "../src/index.ts";

describe("core skill", () => {
  it("replays its section 2 gate from the recordings in the repo", async () => {
    const model = open("cloudflare/clef-flash", {
      from: "replay",
      dir: "lab/fixtures",
    });
    const result = await gate(
      model,
      { command: "find ./tests -name '*.js'" },
      warden,
    );
    expect(["act", "ask", "deny"]).toContain(result.outcome);
  });
});
