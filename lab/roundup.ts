/**
 * Decisions for roundup, the agent supervisor: which notes from its daemon
 * need a Door's model turn, and whether a stopped Agent's last message asks
 * the user something. A plain rule decides first; the model reads only what
 * the rule cannot tell.
 */
import { createHash } from "node:crypto";
import { decision, gate, probability } from "../src/index.ts";
import type { Gated, Model, Spent } from "../src/index.ts";

/** One child in a rupd note: `<name> is <kind> (link)` and its `last:` line. */
export interface NoteEntry {
  readonly name: string;
  readonly kind: string;
  readonly last: string;
}

const entryLine =
  /^(.+?) is (working|idle|done|needs-you|error|starting)\b[^\n]*(?:\n {2}last: (.*))?/gm;

/** The children a rupd note is about, in order. */
export const noteEntries = (note: string): ReadonlyArray<NoteEntry> =>
  [...note.matchAll(entryLine)].map((m) => ({
    name: m[1] ?? "",
    kind: m[2] ?? "",
    last: (m[3] ?? "").trim(),
  }));

/**
 * A digest that says only that children work, with no new words from any of
 * them. Holding it until the Door's next turn hides nothing it could act on.
 */
export const quietNote = (note: string): boolean => {
  const entries = noteEntries(note);
  return (
    note.startsWith("[digest]") &&
    entries.length > 0 &&
    entries.every(
      (entry) =>
        entry.kind === "working" &&
        ["working", "starting", ""].includes(entry.last),
    )
  );
};

/** The risk of holding a note: the Door must act on it now. */
export const doorNeed = decision({
  name: "door-need@1",
  questions: {
    act_now: probability(
      "Must the supervising agent act on this update now: answer a child's question, check a finished result, or unblock, stop or start a child?",
      {
        true: "The update asks the supervisor to act on a child now",
        false: "The update can wait until the supervisor's next turn",
      },
    ),
  },
});

/** Wake the Door at high need, hold at low; the band between wakes it too, so a doubt never hides a note. */
export const doorBands = { wake: 0.8, unsure: 0.2, hold: 0 } as const;

export interface Triaged extends Spent {
  readonly outcome: "wake" | "hold";
  /** The rule held it with no model call, or the model scored it. */
  readonly by: "rule" | "model";
  readonly gated?: Gated;
}

/** Whether the notes rupd holds for a Door should start its turn now. */
export const triage = async (
  model: Model,
  notes: ReadonlyArray<string>,
): Promise<Triaged> => {
  if (notes.every(quietNote)) {
    return { outcome: "hold", by: "rule", costUsd: 0, latencyMs: 0 };
  }
  const gated = await gate(
    model,
    { notes: notes.join("\n\n") },
    doorNeed,
    doorBands,
  );
  return {
    outcome: gated.outcome === "hold" ? "hold" : "wake",
    by: "model",
    gated,
    costUsd: gated.costUsd,
    latencyMs: gated.latencyMs,
  };
};

/**
 * roundup's stop judge, asked of a decision model: its yes/no question,
 * word for word from crates/agents/src/stop_judge.rs.
 */
export const stopAsks = decision({
  name: "stop-asks@1",
  questions: {
    asks: probability("Does the last message ask the user something?", {
      true: "It asks the user something, offers choices or waits on the user",
      false: "It reports a result or says it is done",
    }),
  },
});

/** roundup reads at most the last 4000 bytes of a stop (MAX_INPUT). */
export const stopText = (text: string): { readonly text: string } => ({
  text: text.length > 4000 ? text.slice(-4000) : text,
});

/** roundup's confidence bar: it takes an answer at 0.8 and over or 0.2 and under, and rejects the rest. */
export const stopBands = { asks: 0.8, unsure: 0.2, reports: 0 } as const;

/** `n` of `rows` in an order that looks random and stays the same each run: by a hash of each id. */
export const sample = <Row extends { readonly id: string }>(
  rows: ReadonlyArray<Row>,
  n: number,
): ReadonlyArray<Row> => {
  const key = (row: Row) => createHash("sha1").update(row.id).digest("hex");
  return rows.toSorted((a, b) => key(a).localeCompare(key(b))).slice(0, n);
};
