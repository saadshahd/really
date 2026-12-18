import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { budget, spentUsd } from "../lab/budget.ts";
import {
  decide,
  decision,
  fake,
  labRun,
  makeModel,
  probability,
  scale,
} from "../src/index.ts";

const risks = decision({
  name: "risks@1",
  questions: {
    destructive: probability("Deletes data"),
    impact: scale("How much damage", ["none", "small", "large", "severe"]),
  },
});

const tmp = () => mkdtempSync(join(tmpdir(), "really-"));

describe("lab budget", () => {
  it("budget stops at the cap and closes on a call with no known cost", async () => {
    const dir = mkdtempSync(join(tmpdir(), "really-"));
    const ledger = join(dir, "spend.jsonl");
    const priced = budget(
      fake("f", () => ({ destructive: 0.1, impact: "none" }), { costUsd: 0.6 }),
      1,
      ledger,
    );
    await decide(priced, risks, {});
    await decide(priced, risks, {});
    expect(spentUsd(ledger)).toBeCloseTo(1.2);
    await expect(decide(priced, risks, {})).rejects.toMatchObject({
      name: "SpendCap",
    });

    const unpriced = makeModel("unpriced", async (d, input) => ({
      ...(await fake("f", () => ({}))(d, input)),
      costUsd: undefined,
    }));
    const otherLedger = join(dir, "other.jsonl");
    await expect(
      decide(budget(unpriced, 1, otherLedger), risks, {}),
    ).rejects.toMatchObject({ name: "SpendCap" });
    expect(spentUsd(otherLedger)).toBe(1);
  });

  it("budget calls nothing when a ledger line is unreadable", async () => {
    const ledger = join(mkdtempSync(join(tmpdir(), "really-")), "spend.jsonl");
    writeFileSync(
      ledger,
      '{"at":"x","model":"m","costUsd":0.1}\n{"costUsd":"0"}\n',
    );
    let called = false;
    const watched = makeModel("watched", async (d, input) => {
      called = true;
      return fake("f", () => ({}))(d, input);
    });
    await expect(
      decide(budget(watched, 5, ledger), risks, {}),
    ).rejects.toMatchObject({ code: "InvalidRecord" });
    expect(called).toBe(false);
  });

  it("stops a lab record run at the cap before any live call", async () => {
    const dir = tmp();
    const ledger = join(dir, "spend.jsonl");
    writeFileSync(ledger, '{"at":"x","model":"m","costUsd":1}\n');
    mkdirSync(join(dir, "cases"));
    writeFileSync(
      join(dir, "cases", "c.jsonl"),
      '{"id":"a","input":{},"expected":1}\n',
    );
    const [row] = await labRun({
      patterns: [
        {
          name: "p",
          cases: "c",
          models: ["cloudflare/clef-flash"],
          run: (model, input) => decide(model, risks, input),
          correct: () => true,
        },
      ],
      casesDir: join(dir, "cases"),
      fixturesDir: join(dir, "fixtures"),
      mode: "record",
      guard: (live) => budget(live, 1, ledger),
    });
    expect(row.failed).toBe(1);
    expect(row.firstError).toContain("not called");
    expect(spentUsd(ledger)).toBe(1);
  });

  it("wires the lab's guard export into `really lab run --record`", () => {
    const dir = tmp();
    const ledger = join(dir, "spend.jsonl");
    writeFileSync(ledger, '{"at":"x","model":"m","costUsd":1}\n');
    mkdirSync(join(dir, "cases"));
    writeFileSync(
      join(dir, "cases", "c.jsonl"),
      '{"id":"a","input":{},"expected":1}\n',
    );
    const lab = (guard: string) =>
      writeFileSync(
        join(dir, "index.ts"),
        `import { budget } from ${JSON.stringify(resolve("lab/budget.ts"))}
import { decide, decision, probability } from ${JSON.stringify(resolve("src/index.ts"))}
const risks = decision({ name: "r@1", questions: { x: probability("x") } })
export const patterns = [{ name: "p", cases: "c", models: ["cloudflare/clef-flash"],
  run: (model, input) => decide(model, risks, input), correct: () => true }]
${guard}`,
      );
    const run = () =>
      execFileSync(
        "node",
        [
          resolve("src/cli.ts"),
          "lab",
          "run",
          "--record",
          "--lab",
          join(dir, "index.ts"),
        ],
        { encoding: "utf8", stdio: "pipe" },
      );
    lab(
      `export const guard = (live) => budget(live, 1, ${JSON.stringify(ledger)})`,
    );
    expect(run()).toContain("not called");
    lab("");
    expect(() => run()).toThrow(/no export "guard"/);
    expect(readFileSync(ledger, "utf8")).toBe(
      '{"at":"x","model":"m","costUsd":1}\n',
    );
  });
});
