import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCalls, parseLog, value } from "../src/value.ts";

const at = (second: number) =>
  new Date(Date.UTC(2026, 11, 18, 10, 0, second)).toISOString();

const stop = (second: number, rules: string, provider: string) =>
  `${at(second)} stopJudge rules=${rules} provider=${provider}`;
const permission = (hash: string, answer: string, provider: string) =>
  `2026-12-18T10:01:00Z permissionAdvice rules=agent=7 tool=Bash input=${hash} answer=${answer} provider=${provider}`;

const log = [
  stop(0, "asks", "asks"),
  stop(10, "asks", "asks"),
  stop(20, "reports", "asks"),
  stop(30, "reports", "late"),
  permission("aaaaaaaaaaaaaaaa", "allow", "approve yes=0.9 confidence=0.9"),
  permission("bbbbbbbbbbbbbbbb", "allow", "hold yes=0.1 confidence=0.9"),
  permission("cccccccccccccccc", "allow", "unsure yes=0.6 confidence=0.5"),
  permission("dddddddddddddddd", "deny", "error: timed out"),
  "2026-12-18T10:00:00Z placement rules=top provider=top",
].join("\n");

const row = (
  second: number,
  point: string,
  latencyMs: number,
  costUsd: number | undefined,
  input?: string,
) =>
  JSON.stringify({
    at: `${at(second)}`,
    point,
    input,
    decision: "d",
    model: "m",
    latencyMs,
    costUsd,
  });

// The permission calls come in a different order than their log lines: the hash, not the order, joins them.
const callsText = [
  row(1, "stopJudge", 100, 0.25),
  row(11, "stopJudge", 300, 0.75),
  row(21, "stopJudge", 200, 0.5),
  row(31, "stopJudge", 400, 1),
  row(62, "permissionAdvice", 500, 0.5, "bbbbbbbbbbbbbbbb"),
  row(61, "permissionAdvice", 200, 0.5, "aaaaaaaaaaaaaaaa"),
].join("\n");

describe("value", () => {
  it("scores each point against its base rate and prices it from its own call rows", () => {
    const rows = value(
      parseLog(log, "decide.log"),
      parseCalls(callsText, "calls.jsonl"),
    );
    expect(rows).toEqual([
      {
        point: "stopJudge",
        calls: 4,
        agrees: 2 / 3,
        base: 1 / 2,
        unread: 1 / 4,
        p50Ms: 250,
        p95Ms: 400,
        usdPerCall: 0.625,
        usdPerAgreed: 1.25,
      },
      {
        point: "permissionAdvice",
        calls: 4,
        agrees: 1 / 2,
        base: 3 / 4,
        unread: 1 / 2,
        p50Ms: 350,
        p95Ms: 500,
        usdPerCall: 0.5,
        usdPerAgreed: 2,
      },
    ]);
  });

  it("joins a stop line to the nearest call and each call to one line", () => {
    const rows = value(
      parseLog(
        [stop(0, "asks", "asks"), stop(2, "asks", "asks")].join("\n"),
        "decide.log",
      ),
      parseCalls(
        [row(3, "stopJudge", 900, 0.5), row(40, "stopJudge", 100, 0.25)].join(
          "\n",
        ),
        "calls.jsonl",
      ),
    );
    // The line at :02 takes the call at :03; the line at :00 gets the next one left, at :40.
    expect(rows[0].p95Ms).toBe(900);
    expect(rows[0].p50Ms).toBe(500);
  });

  it("shows no cost for a point with no call row or an unknown cost", () => {
    const rows = value(
      parseLog(log, "decide.log"),
      parseCalls(
        row(61, "permissionAdvice", 200, undefined, "aaaaaaaaaaaaaaaa"),
        "calls.jsonl",
      ),
    );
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
    ).toContain("really value --log <decide.log> --calls <calls.jsonl>");
  });

  it("names the line of a log it cannot read", () => {
    expect(() => parseLog("garbage", "decide.log")).toThrow(
      "decide.log line 1",
    );
  });

  it("names the row of a calls file it cannot read", () => {
    expect(() => parseCalls("{}", "calls.jsonl")).toThrow("calls.jsonl line 1");
    expect(() =>
      parseCalls(
        row(1, "stopJudge", 1, 1).replace("2026-12-18", "never"),
        "calls.jsonl",
      ),
    ).toThrow("calls.jsonl row 1");
  });

  it("prints the table and a verdict per point from the command line", () => {
    const dir = mkdtempSync(join(tmpdir(), "really-value-"));
    writeFileSync(join(dir, "decide.log"), log);
    writeFileSync(join(dir, "calls.jsonl"), callsText + "\n");
    const out = execFileSync(
      "node",
      [
        resolve("src/cli.ts"),
        "value",
        "--log",
        join(dir, "decide.log"),
        "--calls",
        join(dir, "calls.jsonl"),
      ],
      { encoding: "utf8" },
    );
    expect(out).toContain(
      "verdict: permissionAdvice scores under its base rate; keep it in shadow",
    );
    expect(out).toMatch(/^point +agrees +base +unread/);
  });
});
