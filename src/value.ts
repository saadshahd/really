import { Schema } from "effect";
import { addCosts } from "./answer.ts";
import { ReallyError } from "./errors.ts";
import { parseLines } from "./jsonl.ts";
import { aligned, median } from "./lab.ts";

/**
 * A roundup decision point read from decide.log: how a log line finds its call
 * row, what happened (from the rules' field) and what the provider said (from
 * its field). The provider agrees when both name the same class; a provider
 * field that names none is unread.
 */
interface Point {
  /** "hash": the line's input hash names its call. "time": the call nearest in time. */
  readonly join: "hash" | "time";
  readonly happened: (rules: string) => string | undefined;
  readonly said: (provider: string) => string | undefined;
}

const word = (text: string) => text.split(" ")[0];

/** roundup's decision points. The stop judge's rules field is the built-in judge's word; the permission advisor's is the user's allow or deny. */
export const points: Readonly<Record<string, Point>> = {
  stopJudge: {
    join: "time",
    happened: (rules) =>
      /^(asks|reports|middle)$/.test(rules) ? rules : undefined,
    said: (provider) =>
      /^(asks|reports|middle)$/.test(provider) ? provider : undefined,
  },
  permissionAdvice: {
    join: "hash",
    happened: (rules) => /\banswer=(allow|deny)$/.exec(rules)?.[1],
    said: (provider) => ({ approve: "allow", hold: "deny" })[word(provider)],
  },
};

/** One decide.log line: when, the point, and what the rules and the provider said. */
interface Entry {
  readonly at: number;
  readonly point: string;
  readonly rules: string;
  readonly provider: string;
}

/** The lines of a decide.log (`<time> <point> rules=<…> provider=<…>`) at points we know; others are skipped. A line of no such shape throws InvalidRecord. */
export const parseLog = (text: string, source: string): ReadonlyArray<Entry> =>
  text.split("\n").flatMap((line, i) => {
    if (line.trim() === "") {
      return [];
    }
    const m = /^(\S+) (\w+) rules=(.*?) provider=(.*)$/.exec(line);
    if (m === null) {
      throw new ReallyError(
        "InvalidRecord",
        `${source} line ${i + 1}: not "<time> <point> rules=<…> provider=<…>"`,
      );
    }
    const at = Date.parse(m[1]);
    if (Number.isNaN(at)) {
      throw new ReallyError(
        "InvalidRecord",
        `${source} line ${i + 1}: "${m[1]}" is not a time`,
      );
    }
    return m[2] in points
      ? [{ at, point: m[2], rules: m[3], provider: m[4] }]
      : [];
  });

/** One row of the add-on's calls.jsonl: a live call, its point, latency and cost; permissionAdvice rows carry the input hash. */
const CallRow = Schema.Struct({
  at: Schema.String,
  point: Schema.String,
  input: Schema.optional(Schema.String),
  latencyMs: Schema.Number,
  costUsd: Schema.optional(Schema.Number),
});

export interface Call {
  readonly at: number;
  readonly point: string;
  readonly input: string | undefined;
  readonly latencyMs: number;
  readonly costUsd: number | undefined;
}

/** The rows of a calls.jsonl; a row of no such shape or with no time throws InvalidRecord. */
export const parseCalls = (text: string, source: string): ReadonlyArray<Call> =>
  parseLines(text, CallRow, source).map((row, i) => {
    const at = Date.parse(row.at);
    if (Number.isNaN(at)) {
      throw new ReallyError(
        "InvalidRecord",
        `${source} row ${i + 1}: "${row.at}" is not a time`,
      );
    }
    return { ...row, at, input: row.input, costUsd: row.costUsd };
  });

const inputHash = (rules: string) => /\binput=(\w{16})\b/.exec(rules)?.[1];

/**
 * The call behind each entry, or undefined when none is left to join. A call
 * joins one entry: a hash join takes the first unused call with the entry's
 * hash; a time join takes the unused call of the point nearest in time, the
 * earlier entry first.
 */
const join = (
  entries: ReadonlyArray<Entry>,
  calls: ReadonlyArray<Call>,
): ReadonlyArray<Call | undefined> => {
  const free = new Set(calls);
  const joined = new Map<Entry, Call>();
  for (const entry of entries.toSorted((a, b) => a.at - b.at)) {
    const mine = [...free].filter((call) => call.point === entry.point);
    const hash = inputHash(entry.rules);
    const call =
      points[entry.point].join === "hash"
        ? mine.find((c) => hash !== undefined && c.input === hash)
        : mine.toSorted(
            (a, b) => Math.abs(a.at - entry.at) - Math.abs(b.at - entry.at),
          )[0];
    if (call !== undefined) {
      free.delete(call);
      joined.set(entry, call);
    }
  }
  return entries.map((entry) => joined.get(entry));
};

/** What one decision point earned and cost. Rates are of the logged lines; latency and cost are of the lines that found a call row. */
export interface ValueRow {
  readonly point: string;
  readonly calls: number;
  /** Of the calls the provider read: its word matched what happened. */
  readonly agrees: number | undefined;
  /** The majority class's share of what happened. */
  readonly base: number | undefined;
  /** Share of calls the provider left unread: late, unsure or error. */
  readonly unread: number;
  readonly p50Ms: number | undefined;
  readonly p95Ms: number | undefined;
  /** Mean cost per joined call; undefined without a joined call or when a cost is unknown. */
  readonly usdPerCall: number | undefined;
  /** Cost per call over the share of calls that agreed. */
  readonly usdPerAgreed: number | undefined;
}

/** Nearest-rank percentile of `values`, `p` in (0, 1]. */
const percentile = (values: ReadonlyArray<number>, p: number) =>
  values.toSorted((a, b) => a - b)[Math.ceil(p * values.length) - 1];

const share = (part: number, whole: number) =>
  whole === 0 ? undefined : part / whole;

/** One row per decision point in `entries`, each entry joined to its own row of `calls`. */
export const value = (
  entries: ReadonlyArray<Entry>,
  calls: ReadonlyArray<Call>,
): ReadonlyArray<ValueRow> =>
  Object.entries(points).flatMap(([name, point]) => {
    const mine = entries.filter((entry) => entry.point === name);
    if (mine.length === 0) {
      return [];
    }
    const happened = mine.map((entry) => point.happened(entry.rules));
    if (happened.includes(undefined)) {
      throw new ReallyError(
        "InvalidRecord",
        `${name}: rules=${mine[happened.indexOf(undefined)].rules} names no outcome`,
      );
    }
    const said = mine.map((entry) => point.said(entry.provider));
    const read = said.filter((s) => s !== undefined).length;
    const agreed = said.filter((s, i) => s === happened[i]).length;
    const majority = Math.max(
      ...[...new Set(happened)].map(
        (h) => happened.filter((x) => x === h).length,
      ),
    );
    const recorded = join(mine, calls).filter((c) => c !== undefined);
    const usdPerCall = addCosts(recorded.map((c) => c.costUsd));
    const latencies = recorded.map((c) => c.latencyMs);
    const perCall =
      usdPerCall === undefined ? undefined : usdPerCall / recorded.length;
    return [
      {
        point: name,
        calls: mine.length,
        agrees: share(agreed, read),
        base: share(majority, mine.length),
        unread: (mine.length - read) / mine.length,
        p50Ms: recorded.length === 0 ? undefined : median(latencies),
        p95Ms: recorded.length === 0 ? undefined : percentile(latencies, 0.95),
        usdPerCall: recorded.length === 0 ? undefined : perCall,
        usdPerAgreed:
          perCall === undefined || agreed === 0
            ? undefined
            : (perCall * mine.length) / agreed,
      },
    ];
  });

const pct = (x: number | undefined) =>
  x === undefined ? "-" : `${Math.round(x * 100)}%`;
const num = (x: number | undefined, f: (n: number) => string) =>
  x === undefined ? "-" : f(x);

/** Rows as aligned text, then one verdict per point: under its base rate stays in shadow. */
export const formatValue = (rows: ReadonlyArray<ValueRow>): string => {
  const table = [
    [
      "point",
      "agrees",
      "base",
      "unread",
      "p50 ms",
      "p95 ms",
      "$/call",
      "$/agreed",
    ],
    ...rows.map((row) => [
      row.point,
      pct(row.agrees),
      pct(row.base),
      pct(row.unread),
      num(row.p50Ms, (n) => String(Math.round(n))),
      num(row.p95Ms, (n) => String(Math.round(n))),
      num(row.usdPerCall, (n) => n.toFixed(5)),
      num(row.usdPerAgreed, (n) => n.toFixed(5)),
    ]),
  ];
  const verdicts = rows.map((row) =>
    row.agrees === undefined || row.base === undefined
      ? `${row.point}: the provider read no call; keep it in shadow`
      : row.agrees < row.base
        ? `${row.point} scores under its base rate; keep it in shadow`
        : `${row.point} scores at or over its base rate`,
  );
  return [aligned(table), ...verdicts.map((v) => "verdict: " + v)].join("\n");
};
