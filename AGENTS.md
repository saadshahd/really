# really

TypeScript SDK, CLI and lab for agent decisions on decision models. An agent
declares questions in code; `really` asks them on Cloudflare Clef, TypeSafe
Jev, OpenRouter or OpenAI, combines the answers, and measures the patterns.

Start with `node src/cli.ts skills get core`: it is the user guide for agents.

## Layout

```
src/
  question.ts   probability, classify, scale, locate: plain data
  decision.ts   decision(): named questions about one input
  answer.ts     Answer: odds per question, cost, latency, model
  model.ts      Model type; model(id) wraps @effect/ai-*; fake() for tests
  decide.ts     decide(): the only call that reaches a provider
  combine.ts    cascade, jury, batch, permute: Model -> Model
  budget.ts     budget(): spend cap, ledger in .really/spend.jsonl
  jsonl.ts      parseLines: JSONL rows through an effect/Schema
  replay.ts     replay(): record once, replay free
  open.ts       open(id, source): a model wired for live, replay or record
  route.ts      score, route, Trace: pure functions on answers
  fit.ts        fit bands from labelled scores
  calibrate.ts  lab fit: split, held-out coverage, wrong acts, Brier, suspect labels
  moves.ts      gate, pick, rank, rate, check, find, watch
  patterns.ts   atomic, trainingRows
  prices.ts     dated list prices for providers that report no cost
  lab.ts        lab runner and table
  cli.ts        really decide | lab run | skills
lab/
  decisions.ts  decisions with recordings
  claude-code.ts  prompt decisions read from Claude Code transcripts
  advise.ts     the read-only advisor: its verdict beside the user's decision
  backfill.ts   recent prompt decisions -> cases/permission-recent.jsonl
  index.ts      lab patterns
  render-design.py  renders cases/design-check/ PNGs and labels (Pillow)
  cases/        case sets, JSONL; SOURCES.md names each source and license
    design-check/   52 rendered UI PNGs; rerun render-design.py to rebuild
  fixtures/     recordings, one JSONL file per model
examples/       permission-hook.ts: a live auto-approve hook, not installed
                advisor-hook.ts: a read-only hook that records verdicts, not installed
skills/         agent skills, authored with TanStack Intent, printed by the CLI
test/           vitest, offline
```

## Commands

```sh
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm really lab run
pnpm really lab fit
```

## Rules

- Effect stays inside. Export no Effect type from `src/index.ts`; check `dist/index.d.mts` after a build.
- Write no provider adapter. Use `@effect/ai-*` and reach them through `provider.ts`.
- Tests run offline: use `fake()` or a tape. A test that needs the network is a bug.
- Ask before any live provider call. Live calls stop at the cap in `.really/spend.jsonl`; never raise it or delete the file to get past it.
- Score the lab against recordings only. The live auto-approve gate ships as `examples/permission-hook.ts`; install it in no one's settings.
- Check a package version at npm before adding it; pin exact versions.
- A new pattern composes the core: decide, Model -> Model wrappers, and pure functions on answers. Add no `map`; `route` never acts.
- Docs, skills and comments follow plain English: active voice, no hedges, short words.

<!-- intent-maintainer:start -->
## Library Skill Maintenance

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before substantial library source, documentation, examples, tests, or skill work, run `pnpm exec intent maintainer meta generate-skill` and follow the packaged maintainer procedure.
Use the current request and repository evidence. For initial skills, propose a useful batch and reuse any scope already agreed with the maintainer.
Before handing off a skill batch or library change, run `pnpm exec intent maintainer review --json`. Follow the maintainer procedure to update affected guidance, run task checks, and record completed review outcomes. Report an evidence-backed no-op or missing evidence explicitly.
Create and incrementally maintain domain_map.yaml, skill_spec.md, and skill_tree.yaml in the established artifact location for every skill batch. Preserve prior tasks, maintainer decisions, and remaining work.
Keep maintainer decisions and changes in the repository; do not require the user to repeat the procedure in later sessions.
Use intent maintainer setup to initialize missing records, maintainer add to register skills, maintainer status to identify work, and maintainer sync to update generated metadata. Finish with intent maintainer check.
<!-- intent-maintainer:end -->
