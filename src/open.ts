import { budget } from "./budget.ts";
import { model } from "./model.ts";
import type { Model } from "./model.ts";
import { replay } from "./replay.ts";

/** Where a model's answers come from: live calls, a recording, or live calls that record. */
export type Source =
  | { readonly from: "live" }
  | { readonly from: "replay"; readonly dir: string }
  | { readonly from: "record"; readonly dir: string };

/**
 * A provider model wired for a source. Live and record calls go through
 * `budget` (default $5 in .really/spend.jsonl); replay spends nothing.
 *
 * Core: `replay(budget(model(id), capUsd), dir, "record")`, `replay(model(id), dir)` or `budget(model(id), capUsd)`
 */
export const open = (id: string, source: Source, capUsd = 5): Model => {
  switch (source.from) {
    case "live":
      return budget(model(id), capUsd);
    case "replay":
      return replay(model(id), source.dir);
    case "record":
      return replay(budget(model(id), capUsd), source.dir, "record");
  }
};
