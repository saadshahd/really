import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Longest the command may run before the call fails, so a hung login cannot hang a decision. */
const COMMAND_TIMEOUT_MS = 30_000;

/**
 * A command whose stdout is a token, and the header that carries it. The command runs
 * without a shell, so each argument reaches it as written.
 */
export interface TokenHelper {
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
  /** How long a token stays in use after the command printed it; set it below the token's real lifetime. */
  readonly lifetimeMs: number;
  /** Header that carries the token; else authorization. */
  readonly header?: string;
  /** Written before the token; else "Bearer " for authorization and nothing for another header. */
  readonly prefix?: string;
}

/** A token held until its lifetime ends, shared by calls that overlap, dropped on demand. */
export interface HeldToken {
  readonly get: () => Promise<string>;
  readonly drop: () => void;
}

const printed = async (helper: TokenHelper): Promise<string> => {
  const { stdout } = await run(helper.command, [...(helper.args ?? [])], {
    timeout: COMMAND_TIMEOUT_MS,
    encoding: "utf8",
  });
  const token = stdout.trim();
  if (token === "") {
    throw new Error(`${helper.command} printed no token`);
  }
  return token;
};

/** Runs the helper when no token is held or the held one has outlived its lifetime. */
export const holdToken = (helper: TokenHelper): HeldToken => {
  let held: { readonly token: string; readonly until: number } | undefined;
  let running: Promise<string> | undefined;
  return {
    get: async () => {
      if (held !== undefined && Date.now() < held.until) {
        return held.token;
      }
      running ??= printed(helper)
        .then((token) => {
          held = { token, until: Date.now() + helper.lifetimeMs };
          return token;
        })
        .finally(() => {
          running = undefined;
        });
      return running;
    },
    drop: () => {
      held = undefined;
    },
  };
};
