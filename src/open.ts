import { model } from "./model.ts";
import type { Endpoint, Model } from "./model.ts";
import { replay } from "./replay.ts";

/** Where a model's answers come from: live calls, a recording, or live calls that record. */
export type Source =
  | { readonly from: "live" }
  | { readonly from: "replay"; readonly dir: string }
  | { readonly from: "record"; readonly dir: string };

/**
 * A provider model wired for a source. `guard` wraps each live model, so
 * live and record calls pass through it; replay never calls live.
 *
 * Core: `replay(guard(model(id, endpoint)), dir, "record")`, `replay(model(id, endpoint), dir)` or `guard(model(id, endpoint))`
 */
export const open = (
  id: string,
  source: Source,
  endpoint: Endpoint = {},
  guard: (live: Model) => Model = (live) => live,
): Model => {
  switch (source.from) {
    case "live":
      return guard(model(id, endpoint));
    case "replay":
      return replay(model(id, endpoint), source.dir);
    case "record":
      return replay(guard(model(id, endpoint)), source.dir, "record");
  }
};
