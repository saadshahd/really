/**
 * Read the turns a roundup Door spent on notes from roundup's daemon
 * (rupd) out of a Claude Code transcript. A Door gets each [digest],
 * [wake], [settled], [stopped], [compacted] or [auto todo] note as a peer
 * message and takes a full model turn on it. Each turn here keeps the
 * notes that woke it, the tools the Door called, whether one of them acted,
 * and what the turn cost.
 */
import { Option, Schema } from "effect";

/** The Claude list prices in USD per 1M tokens, seen 2026-12-18 at platform.claude.com/docs/en/about-claude/pricing. */
const claudePrices: Readonly<
  Record<
    string,
    {
      readonly input: number;
      readonly write5m: number;
      readonly write1h: number;
      readonly read: number;
      readonly output: number;
    }
  >
> = {
  "claude-fable-5-2": {
    input: 8,
    write5m: 10,
    write1h: 16,
    read: 0.2,
    output: 40,
  },
  "claude-opus-5-5": {
    input: 4,
    write5m: 5,
    write1h: 8,
    read: 0.2,
    output: 20,
  },
  "claude-opus-5": {
    input: 5,
    write5m: 6.25,
    write1h: 10,
    read: 0.5,
    output: 25,
  },
  "claude-sonnet-5-5": {
    input: 2,
    write5m: 2.5,
    write1h: 4,
    read: 0.1,
    output: 10,
  },
  "claude-haiku-5-5": {
    input: 0.1,
    write5m: 0.125,
    write1h: 0.2,
    read: 0.01,
    output: 0.5,
  },
};

/** Tools whose call changes something: a Door that calls none of them only read, waited or wrote text. */
export const acting: ReadonlySet<string> = new Set([
  "agent_prompt",
  "agent_spawn",
  "agent_stop",
  "agent_interrupt",
  "agent_resume",
  "agent_run",
  "agent_land",
  "agent_discard",
  "agent_set_order",
  "agent_handoff",
  "agent_check_report",
  "message_send",
  "message_report",
  "message_acceptResult",
  "message_verifyResult",
  "message_resolveResult",
  "message_resumeWork",
  "todo_create",
  "todo_update",
  "todo_complete",
  "todo_comment",
  "todo_assign",
  "pad_create",
  "pad_write",
  "pad_append",
  "pad_appendSection",
  "pad_keep",
  "pad_need",
  "AskUserQuestion",
  "Edit",
  "Write",
  "Agent",
]);

const Usage = Schema.Struct({
  input_tokens: Schema.optional(Schema.Number),
  output_tokens: Schema.optional(Schema.Number),
  cache_read_input_tokens: Schema.optional(Schema.Number),
  cache_creation_input_tokens: Schema.optional(Schema.Number),
  cache_creation: Schema.optional(
    Schema.Struct({
      ephemeral_5m_input_tokens: Schema.optional(Schema.Number),
      ephemeral_1h_input_tokens: Schema.optional(Schema.Number),
    }),
  ),
});
type Usage = typeof Usage.Type;

const Entry = Schema.Struct({
  type: Schema.String,
  timestamp: Schema.optional(Schema.String),
  origin: Schema.optional(
    Schema.Struct({ kind: Schema.optional(Schema.String) }),
  ),
  message: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      model: Schema.optional(Schema.String),
      content: Schema.optional(Schema.Unknown),
      usage: Schema.optional(Usage),
    }),
  ),
});
type Entry = typeof Entry.Type;

const Block = Schema.Struct({
  type: Schema.String,
  name: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  input: Schema.optional(Schema.Unknown),
});

const entryOf = Schema.decodeUnknownOption(Schema.fromJsonString(Entry));
const blockOf = Schema.decodeUnknownOption(Block);

/** One Door turn that roundup's notes started. */
export const DoorTurn = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  /** The project folder name under ~/.claude/projects. */
  source: Schema.String,
  model: Schema.String,
  /** The note bodies that started the turn, in order. */
  notes: Schema.Array(Schema.String),
  /** Every tool the turn called, roundup tools by their bare name. */
  tools: Schema.Array(Schema.String),
  acted: Schema.Boolean,
  /** An acting call named an Agent the notes are about, by id or Rail name. */
  actedOnNote: Schema.Boolean,
  /** Characters of text the Door wrote in the turn. */
  said: Schema.Number,
  costUsd: Schema.Number,
  ms: Schema.Number,
});
export type DoorTurn = typeof DoorTurn.Type;

const rupd = 'from-name="rupd"';

/** The notes rupd sends a Door about its children; an order or a Todo list sent to a child starts no Door turn. */
const doorNote =
  /^\[(digest|wake|settled|stopped|compacted|auto todo|return)\b/;

/** The note body inside rupd's cross-session wrapper, or undefined when the entry is not a rupd note. */
const noteOf = (entry: Entry): string | undefined => {
  const content = entry.message?.content;
  if (
    entry.type !== "user" ||
    typeof content !== "string" ||
    !content.includes(rupd)
  ) {
    return undefined;
  }
  const start = content.indexOf(">", content.indexOf(rupd)) + 1;
  const end = content.indexOf("</cross-session-message>", start);
  return content.slice(start, end === -1 ? undefined : end).trim();
};

const blocks = (entry: Entry) => {
  const content = entry.message?.content;
  return Array.isArray(content)
    ? content.flatMap((block) => Option.toArray(blockOf(block)))
    : [];
};

const roundupTool =
  /mcp__roundup__(\w+)|\brup (agent|message|todo|pad) ([a-z-]+)/g;
const kebab = (word: string) =>
  word.replaceAll(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** The tools one tool_use block calls: itself, and the roundup tools a script or shell command inside it names. */
const toolsOf = (name: string, input: unknown): ReadonlyArray<string> => {
  const own = name.replace(/^mcp__roundup__/, "");
  const text =
    typeof input === "object" && input !== null ? JSON.stringify(input) : "";
  const inner = [...text.matchAll(roundupTool)].map(
    (m) => m[1] ?? `${m[2] ?? ""}_${kebab(m[3] ?? "")}`,
  );
  const asked = /tools\.AskUserQuestion|tools\.Agent\(/.test(text)
    ? [text.includes("AskUserQuestion") ? "AskUserQuestion" : "Agent"]
    : [];
  return name === "REPL" || name === "Bash" ? [own, ...inner, ...asked] : [own];
};

/** USD for one API call's usage on `model`; 0 for a model with no price row. */
export const turnCost = (model: string, usage: Usage): number => {
  const price = claudePrices[model.replace(/\[.*\]$/, "")];
  if (price === undefined) {
    return 0;
  }
  const created = usage.cache_creation_input_tokens ?? 0;
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const five =
    usage.cache_creation === undefined
      ? created
      : (usage.cache_creation.ephemeral_5m_input_tokens ?? 0);
  return (
    ((usage.input_tokens ?? 0) * price.input +
      five * price.write5m +
      hour * price.write1h +
      (usage.cache_read_input_tokens ?? 0) * price.read +
      (usage.output_tokens ?? 0) * price.output) /
    1e6
  );
};

/** The Agents `notes` are about: each linked id, quoted as a tool input quotes it, and each Rail name. */
const named = (notes: ReadonlyArray<string>): ReadonlyArray<string> =>
  notes
    .flatMap((note) => [
      ...[...note.matchAll(/roundup:\/\/agent\/(\d+)/g)].flatMap((m) => [
        `"${m[1] ?? ""}"`,
        `\\"${m[1] ?? ""}\\"`,
        `'${m[1] ?? ""}'`,
      ]),
      ...[
        ...note.matchAll(
          /^(.+?) is (?:working|idle|done|needs-you|error|starting)\b/gm,
        ),
      ].map((m) => m[1] ?? ""),
    ])
    .filter((name) => name.length > 2);

type Open = {
  notes: Array<string>;
  first: Entry;
  last: string;
  tools: Array<string>;
  acts: Array<string>;
  said: number;
  usage: Map<string, { model: string; usage: Usage }>;
  answered: boolean;
};

/**
 * Every Door turn in `transcript` that rupd's notes started, in order. Notes
 * that arrive before the Door answers join one turn; the turn ends at the
 * next prompt. A line that does not fit Entry is skipped.
 */
export const doorTurns = (
  transcript: string,
  source: string,
  session: string,
): ReadonlyArray<DoorTurn> => {
  const turns: Array<DoorTurn> = [];
  let open: Open | undefined;
  const close = () => {
    if (
      open === undefined ||
      !open.answered ||
      !open.notes.every((note) => doorNote.test(note))
    ) {
      open = undefined;
      return;
    }
    const calls = [...open.usage.values()];
    turns.push({
      id: `${session}:${String(turns.length)}`,
      at: open.first.timestamp ?? "",
      source,
      model: calls[0]?.model ?? "",
      notes: open.notes,
      tools: open.tools,
      acted: open.tools.some((tool) => acting.has(tool)),
      actedOnNote: named(open.notes).some((name) =>
        open?.acts.some((input) => input.includes(name)),
      ),
      said: open.said,
      costUsd: calls.reduce(
        (sum, call) => sum + turnCost(call.model, call.usage),
        0,
      ),
      ms: Date.parse(open.last) - Date.parse(open.first.timestamp ?? open.last),
    });
    open = undefined;
  };
  for (const line of transcript.split("\n")) {
    const entry = Option.getOrUndefined(entryOf(line));
    if (entry === undefined) {
      continue;
    }
    const note = noteOf(entry);
    if (note !== undefined) {
      if (open?.answered === true) {
        close();
      }
      open ??= {
        notes: [],
        first: entry,
        last: entry.timestamp ?? "",
        tools: [],
        acts: [],
        said: 0,
        usage: new Map(),
        answered: false,
      };
      open.notes.push(note);
      continue;
    }
    if (open === undefined) {
      continue;
    }
    if (entry.type === "user" && typeof entry.message?.content === "string") {
      close();
      continue;
    }
    if (entry.type !== "assistant") {
      continue;
    }
    open.answered = true;
    open.last = entry.timestamp ?? open.last;
    const { id, model, usage } = entry.message ?? {};
    if (id !== undefined && usage !== undefined) {
      open.usage.set(id, { model: model ?? "", usage });
    }
    for (const block of blocks(entry)) {
      if (block.type === "tool_use") {
        const called = toolsOf(block.name ?? "", block.input);
        open.tools.push(...called);
        if (called.some((tool) => acting.has(tool))) {
          open.acts.push(JSON.stringify(block.input ?? null));
        }
      }
      if (block.type === "text") {
        open.said += block.text?.length ?? 0;
      }
    }
  }
  close();
  return turns;
};
