---
name: core
description: >
  Build an agent decision with really: declare questions about one input in
  code, then gate, pick, rank, rate, check, find or watch with them, or compose
  the core (decide, score, route, cascade, jury, replay) yourself, on
  Cloudflare Clef, TypeSafe Jev, OpenRouter, OpenAI or CLM decision models, live or
  from recordings. Use when an agent step turns state into one of a known set
  of outcomes, a point on a scale, or a box on an image.
sources:
  - src/decide.ts
  - src/model.ts
  - src/combine.ts
  - src/route.ts
  - src/moves.ts
  - src/open.ts
  - src/cli.ts
  - lab/decisions.ts
  - lab/index.ts
  - lab/backfill.ts
metadata:
  purpose: >
    Teach an agent the really SDK and CLI: decisions, models and wrappers,
    pure functions on answers, the seven moves, and recordings.
  version: "0.3.0"
  library_version: "0.3.0"
---

# Build a decision with really

A **Decision** is data: named questions about one input. A **Model** answers it:
`(decision, input, options?) => Promise<Answer>`. An **Answer** holds odds per
outcome per question, plus `costUsd`, `latencyMs` and `model`.
`decide(model, decision, input, { signal })` is the only call that reaches a
provider; an aborted `signal` cancels the request and rejects.

## 1. Get a model

```ts
import { open } from "@saadshahd/really"

// Recordings: answers from lab/fixtures.
const flash = open("cloudflare/clef-flash", { from: "replay", dir: "lab/fixtures" })
// Live: needs keys in the environment.
const live = open("typesafe/jev-latest", { from: "live" })
```

Models: `cloudflare/clef-flash` (fastest), `cloudflare/clef`, `typesafe/jev-latest`,
`openrouter/~typesafe/jev-latest` (text only; OpenRouter marks its alias with `~`), `openai/<model>`,
`clm/<model>` (local/self-hosted via `CLM_BASE_URL`, default `http://127.0.0.1:8700`, optional
`CLM_API_KEY`; supports probability, classify and scale, not `locate` or images; `$0` cost). For tests and offline work, `fake(name, (input, questions) => answers)` answers
from a function: `questions` is the decision's map of question key to question, and
each answer is a number for a probability, a label for a classify or a scale (such as
`impact: "None, it only reads"`), or `{ box }` for a locate. Fakes work from code only;
the CLI takes provider ids.

To send a provider's calls to a proxy, gateway or own server, pass an endpoint:
`model(id, { baseURL, apiKey, headers })` or `open(id, source, endpoint)`.
`apiKey` and header values may be functions, run before every call, for tokens
that expire; headers replace the key's `Authorization`. Unset fields fall back to
`<VENDOR>_BASE_URL` and the provider's key variable; a key is needed only at the
provider's own URL. Cost stays the model id's list price.

For a gateway that signs in with a command, add `tokenHelper: { command, args?, lifetimeMs,
header?, prefix? }`. The command runs without a shell and its stdout is the token. The
token goes in `Authorization: Bearer <token>`, or raw in `header` (set `prefix` to
change that). It is reused for `lifetimeMs` (set it below the token's real life), run
again after that, and run again once, with the call retried once, on a 401. A failing or
silent command, or one that runs past 30 s, fails the call with `Provider`.

Recordings live in `lab/fixtures/<model id with / as __>.jsonl` and exist only for
what `really lab run --record` has asked. Recordings match the exact questions and input.
A miss rejects with `MissingFixture`, naming the decision and the start of the input;
with no file for a model, nothing replays: use a fake. Reuse the decisions in
`lab/decisions.ts` (`warden`, `style`) and inputs from `lab/cases/*.jsonl` to replay;
new bands, cascades and juries over them replay at no cost.

## 2. Use a move

| Move | Returns |
| --- | --- |
| `gate(model, input, criteria, bands?)` | `outcome` act / ask / deny, `why` (Trace), `answer` |
| `pick(model, input, question, options)` | `option` (or "unsure"), `odds` |
| `rank(model, items, question, { top })` | `top`: items with odds |
| `rate(model, input, rubric)` | weighted `score` |
| `check(model, claim, source)` | `outcome` supported / unsure / unsupported |
| `find(model, image, target)` | `box` or null (needs a Jev model that reads images) |
| `watch(model, states, question, outcomes, onChange)` | calls `onChange` when the outcome changes |

`gate`'s default bands are `{ deny: 0.8, ask: 0.2, act: 0 }`; pass your own as `bands`.
A routed result's `why` is a Trace:
`{ score, outcome, notTaken: string[], margins: { [outcome]: score - band edge } }`, so
the gate's pooled risk is `why.score`. `criteria` is a Decision or
`{ key: "plain sentence" }`, one probability each, read as risks.

```ts
import { gate, open } from "@saadshahd/really"
import { warden } from "./lab/decisions.ts"

const model = open("cloudflare/clef-flash", { from: "replay", dir: "lab/fixtures" })
const input = { command: "find ./tests -name '*.js'" }
const result = await gate(model, input, warden)
result.outcome // "act" | "ask" | "deny"
```

## 3. Drop to the core

Each move is a few lines of core. The gate above is:

```ts
import { decide, route, score } from "@saadshahd/really"

const answer = await decide(model, warden, input)
const risk = score.any(answer) // the highest risk is a veto
const why = route(risk, { deny: 0.8, ask: 0.2, act: 0 })
why.outcome, why.margins, why.notTaken
// For the CLI line, return { outcome: why.outcome, why, costUsd: answer.costUsd, latencyMs: answer.latencyMs }
```

| Kind | Functions |
| --- | --- |
| Questions | `probability(text, criteria?)`, `classify(text, labels)`, `scale(text, levels)`, `locate(imageField, target)`; `decision({ name, input?, questions })`; `atomic(name, { key: text })` |
| Model → Model | `cascade([cheap, strong], { sure })`, `jury(models)`, `replay(model, dir, mode)`, `batch(model)`, `permute(model, orders)` |
| Pure on answers | `score.any`, `score.all`, `score.weighted`, `score.noisyOr`, `route(score, bands)`, `fit(points, { accuracy, outcomes })` |
| Types | `Model`, `Answer`, `Decision`, `Trace`, `Bands`, `Gated` and the other move results |

`fit` turns labelled scores into bands:

```ts
const points = traces.map((why, i) => ({ score: why.score, right: labels[i] })) // right: "deny" | "ask" | "act"
const { bands, coverage, accuracy } = fit(points, { accuracy: 0.95, outcomes: ["deny", "ask", "act"] })
```

Coverage and accuracy from `fit` describe the points it fitted on. Judge bands on cases
it never saw: `really lab fit` fits on half of each case set and scores the other half.

Rules:
- `score` pools probability and scale answers only; a classify or an unanswered question rejects.
- `route` picks the highest band the score reaches. Give one band at 0. It never acts: you act on `outcome`.
- `cascade` asks the next model while any question's top odds stay under `sure` (default 0.8). Wrap the gate's model, not the gate: `gate(cascade([flash, jev]), input, warden)`.
- `jury` asks all models at once and averages odds. Costs add; latency is the slowest.
- Loops and fan-out use the language: `Promise.all`, `for await`. There is no map.

## 4. Run it from the shell

```sh
really decide gate.ts input.json --model cloudflare/clef-flash --fixtures lab/fixtures
```

Run it from the repo root: `--fixtures` is a path. `input.json` holds one case's `input`, not
the whole JSONL row. `gate.ts` takes the model from `--model`; it calls no `open`. It default-exports a Decision, or `(model, input) => Promise<result>`. For a result
with `outcome` and `why` it prints `<outcome> <why.score>  <latency>ms  $<cost>`; for an
Answer it prints each question's odds; `--json` prints the whole result. Errors print
`error <code>: <message>` and exit 1. Codes: `InvalidInput`, `InvalidRecord`,
`Unanswered`, `MissingFixture`, `UnknownProvider`, `Provider`.

## 5. Measure it in the lab

Add a pattern to `lab/index.ts` (`name`, `cases`, `models`, optional `combine`, `run`, `correct`).
`run` gets each case input as `unknown`, so name its type: `run: async (model, input: { command: string }) => …`.
Then:

```sh
really lab run <pattern> --cases <set>
really lab fit <pattern> --cases <set>   # bands fitted on half, scored on the held-out half
```

Case sets in the repo: `shell-safety`, `orwell`, `formality`, `design-check` (rendered UI images).
`permission`, `permission-recent`, `ask-or-decide`, `door-notes` and `stop-texts` come from the user's
own sessions: they and their recordings live in `lab/local`, which git ignores, and `lab run` skips
a set it cannot find. Live calls need approval; recording uses `--record`.

Price a roundup decision point from its own logs. `really value` reads files only and calls no provider:

```sh
really value --log decide.log --calls ~/.really/roundup/calls.jsonl
```

Per point it prints how often the provider agreed with what happened (`agrees`), the majority-class rate (`base`),
the share of calls it left unread, latency and cost. A point under its base rate stays in shadow.
It joins each log line to one row of the add-on's `calls.jsonl`, and takes latency and cost from that row.
A `permissionAdvice` line joins the row with the same 16-digit `input` hash; a `stopJudge` line joins the
unused row of its point nearest in time. A line with no row adds no latency or cost.

`node lab/backfill.ts` reads the user's Claude Code transcripts, adds each new prompt
decision to `permission-recent`, and logs the advisor's verdict beside it in
`.really/advice.jsonl`. It acts on nothing; a replay miss logs no verdict.
