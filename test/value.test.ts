import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLog, value } from "../src/value.ts";
import type { Answer } from "../src/answer.ts";

const answer = (
  decision: string,
  latencyMs: number,
  costUsd: number | undefined,
): Answer => ({
  decision,
  model: "m",
  input: { latencyMs },
  odds: {},
  usage: {},
  costUsd,
  latencyMs,
});

const stop = (rules: string, provider: string) =>
  `2026-12-18T10:00:00Z stopJudge rules=${rules} provider=${provider}`;
const permission = (answer: string, provider: string) =>
  `2026-12-18T10:00:00Z permissionAdvice rules=agent=7 tool=Bash input=0123456789abcdef answer=${answer} provider=${provider}`;

const log = [
  stop("asks", "asks"),
  stop("asks", "asks"),
  stop("reports", "asks"),
  stop("reports", "late"),
  permission("allow", "approve yes=0.9 confidence=0.9"),
  permission("allow", "hold yes=0.1 confidence=0.9"),
  permission("allow", "unsure yes=0.6 confidence=0.5"),
  permission("deny", "error: timed out"),
  "2026-12-18T10:00:00Z placement rules=top provider=top",
].join("\n");

const calls = [
  answer("stop-asks@1", 100, 0.25),
  answer("stop-asks@1", 300, 0.75),
  answer("warden-wait@2", 200, 0.5),
];

describe("value", () => {
  it("scores each point against its base rate and prices it from the recordings", () => {
    const rows = value(parseLog(log, "decide.log"), calls);
    expect(rows).toEqual([
      {
        point: "stopJudge",
        calls: 4,
        agrees: 2 / 3,
        base: 1 / 2,
        unread: 1 / 4,
        p50Ms: 200,
        p95Ms: 300,
        usdPerCall: 0.5,
        usdPerAgreed: 1,
      },
      {
        point: "permissionAdvice",
        calls: 4,
        agrees: 1 / 2,
        base: 3 / 4,
        unread: 1 / 2,
        p50Ms: 200,
        p95Ms: 200,
        usdPerCall: 0.5,
        usdPerAgreed: 2,
      },
    ]);
  });

  it("shows no cost for a point with no recording or an unknown cost", () => {
    const rows = value(parseLog(log, "decide.log"), [
      answer("warden-wait@2", 200, undefined),
    ]);
    expect(rows.map((r) => [r.point, r.usdPerCall, r.p50Ms])).toEqual([
      ["stopJudge", undefined, undefined],
      ["permissionAdvice", undefined, 200],
    ]);
  });

  it("prints usage for --help", () => {
    expect(
      execFileSync("node", [resolve("src/cli.ts"), "value", "--help"], {
        encoding: "utf8",
      }),
    ).toContain("really value --log <decide.log> --record <dir>");
  });

  it("names the line of a log it cannot read", () => {
    expect(() => parseLog("garbage", "decide.log")).toThrow(
      "decide.log line 1",
    );
  });

  it("prints the table and a verdict per point from the command line", () => {
    const dir = mkdtempSync(join(tmpdir(), "really-value-"));
    writeFileSync(join(dir, "decide.log"), log);
    const record = join(dir, "calls");
    execFileSync("mkdir", [record]);
    writeFileSync(
      join(record, "m.jsonl"),
      calls
        .map((a, i) => JSON.stringify({ key: String(i), answer: a }))
        .join("\n") + "\n",
    );
    const out = execFileSync(
      "node",
      [
        resolve("src/cli.ts"),
        "value",
        "--log",
        join(dir, "decide.log"),
        "--record",
        record,
      ],
      { encoding: "utf8" },
    );
    expect(out).toContain(
      "verdict: permissionAdvice scores under its base rate; keep it in shadow",
    );
    expect(out).toMatch(/^point +agrees +base +unread/);
  });
});
