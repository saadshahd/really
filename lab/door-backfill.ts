#!/usr/bin/env node
/**
 * Backfill: read every Door turn that roundup's notes started out of the
 * user's Claude Code transcripts into .really/door-turns.jsonl, then draw the
 * door-notes case set from them into lab/local/cases/door-notes.jsonl. Both are
 * rewritten each run. It reads transcripts only.
 *
 * A case is the notes of one turn about children that the quiet rule does not
 * hold. `wake`: an acting call of the Door named a child of the notes.
 * `hold`: the Door called no acting tool. A turn that acted on something
 * else is left out: its label is unclear.
 *
 *   node lab/door-backfill.ts [--projects ~/.claude/projects]
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { doorTurns } from "./door-turns.ts";
import type { DoorTurn } from "./door-turns.ts";
import { local } from "./local.ts";
import { quietNote, sample } from "./roundup.ts";

const { values } = parseArgs({
  options: {
    projects: {
      type: "string",
      default: join(homedir(), ".claude", "projects"),
    },
  },
});

const turns = readdirSync(values.projects, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap(({ name: project }) =>
    readdirSync(join(values.projects, project))
      .filter((name) => name.endsWith(".jsonl"))
      .flatMap((name) => {
        const text = readFileSync(join(values.projects, project, name), "utf8");
        return text.includes(String.raw`from-name=\"rupd\"`)
          ? doorTurns(text, project, basename(name, ".jsonl"))
          : [];
      }),
  )
  .toSorted((a, b) => a.at.localeCompare(b.at));

mkdirSync(".really", { recursive: true });
writeFileSync(
  join(".really", "door-turns.jsonl"),
  turns.map((turn) => JSON.stringify(turn) + "\n").join(""),
);

const childNotes = (turn: DoorTurn) =>
  turn.notes.every((note) => /^\[(digest|wake)\]/.test(note)) &&
  !turn.notes.every(quietNote);
const draw = (label: "wake" | "hold", keep: (turn: DoorTurn) => boolean) =>
  sample(
    turns.filter((turn) => childNotes(turn) && keep(turn)),
    perLabel,
  ).map((turn) => ({
    id: turn.id,
    input: { notes: turn.notes.join("\n\n") },
    expected: label,
  }));
const perLabel = 150;
const cases = [
  ...draw("wake", (turn) => turn.actedOnNote),
  ...draw("hold", (turn) => !turn.acted),
];
mkdirSync(join(local, "cases"), { recursive: true });
writeFileSync(
  join(local, "cases", "door-notes.jsonl"),
  cases.map((row) => JSON.stringify(row) + "\n").join(""),
);

const usd = (rows: ReadonlyArray<DoorTurn>) =>
  `$${rows.reduce((sum, turn) => sum + turn.costUsd, 0).toFixed(0)}`;
const share = (part: number, whole: number) =>
  `${String(part)} (${((100 * part) / Math.max(1, whole)).toFixed(1)}%)`;
const acted = turns.filter((turn) => turn.acted);
const onNote = turns.filter((turn) => turn.actedOnNote);
const held = turns.filter((turn) => turn.notes.every(quietNote));
const missed = held.filter((turn) => turn.actedOnNote);
/** Seconds from each held turn the Door acted on to its next note turn, when a held note would reach it. */
const waits = missed
  .flatMap((turn) => {
    const session = turn.id.split(":")[0] ?? "";
    const next = turns.find(
      (later) => later.id.startsWith(`${session}:`) && later.at > turn.at,
    );
    return next === undefined
      ? []
      : [(Date.parse(next.at) - Date.parse(turn.at)) / 1000];
  })
  .toSorted((a, b) => a - b);
const median = (rows: ReadonlyArray<number>) =>
  rows.toSorted((a, b) => a - b)[Math.floor(rows.length / 2)] ?? 0;
console.log(
  [
    `door turns: ${String(turns.length)} in ${String(new Set(turns.map((turn) => turn.id.split(":")[0])).size)} sessions, ${turns[0]?.at ?? ""} to ${turns.at(-1)?.at ?? ""}; list cost ${usd(turns)}`,
    `acted: ${share(acted.length, turns.length)}; acted on a named child: ${share(onNote.length, turns.length)}`,
    `no acting call: ${share(turns.length - acted.length, turns.length)}, ${usd(turns.filter((turn) => !turn.acted))}; median ${median(turns.filter((turn) => !turn.acted).map((turn) => turn.costUsd)).toFixed(3)} USD and ${String(median(turns.filter((turn) => !turn.acted).map((turn) => turn.ms)))} ms each`,
    `quiet rule holds: ${share(held.length, turns.length)}, saves ${usd(held)}; of those the Door acted on a named child in ${share(missed.length, held.length)}, next turn a median ${median(waits).toFixed(0)} s later`,
    `door-notes cases: ${String(cases.length)}`,
  ].join("\n"),
);
