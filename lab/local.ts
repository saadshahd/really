import { join } from "node:path";

/**
 * The user's own case sets and their recordings, drawn from Claude Code
 * transcripts. git ignores this folder, so the repo and the npm package hold none of it.
 */
export const local = join(import.meta.dirname, "local");
