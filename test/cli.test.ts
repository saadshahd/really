import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const cli = resolve("src/cli.ts");
const really = (...args: Array<string>) =>
  execFileSync("node", [cli, ...args], { encoding: "utf8" }).trim();

describe("cli", () => {
  it("decides from a file in one terse line", () => {
    const dir = mkdtempSync(join(tmpdir(), "really-cli-"));
    writeFileSync(
      join(dir, "gate.ts"),
      `import { fake, gate } from ${JSON.stringify(resolve("src/index.ts"))}
export default (_model, input) => gate(fake("o", () => ({ hedge: 0.9 })), input, { hedge: "hedges" })
`,
    );
    writeFileSync(
      join(dir, "input.json"),
      JSON.stringify({ text: "it seems so" }),
    );
    expect(
      really(
        "decide",
        join(dir, "gate.ts"),
        join(dir, "input.json"),
        "--model",
        "typesafe/jev-latest",
        "--fixtures",
        dir,
      ),
    ).toBe("deny 0.900  0ms  $0.000000");
  });

  it("prints the core skill without frontmatter", () => {
    expect(really("skills", "get", "core")).toMatch(
      /^# Build a decision with really/,
    );
  });

  it("fails with a code and exit 1", () => {
    expect(() =>
      execFileSync("node", [cli, "nope"], { stdio: "pipe" }),
    ).toThrow(/unknown command/);
  });
});
