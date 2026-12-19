# really skill spec

## Coverage and batch history

- 2026-12-17, really 0.0.0: authored `core` (domain `decisions`) from src/ and lab/.
  Tasks: declare a decision; compose a gate, cascade, jury or ranking; run live or from fixtures; add a lab pattern.

- 2026-12-17, really 0.0.0, revision 2: rewrote `core` for the approved Work order revision 7 (Hickey core plus seven moves; no plan tree, no map).
  Tasks: moves first, then the core expansion each move prints; recordings replace the HTTP tape.

- 2026-12-17, really 0.0.0, revision 3: added the read-only advisor backfill to `core` section 5.
  Task: refresh `permission-recent` from Claude Code transcripts and read the advisor's verdicts.

- 2026-12-18, really 0.0.0, revision 4: added `clm/<model>` local/self-hosted provider support to `core` section 1.
  Task: run decisions against a CLM server (`CLM_BASE_URL`, optional `CLM_API_KEY`, `$0` cost, no `locate`/images).

- 2026-12-18, @saadshahd/really 0.1.0, revision 5: renamed the package in imports; moved the transcript case sets to `lab/local` in section 5; swapped the section 2 gate input for a `shell-safety` case.
  Task: replay the section 2 gate from the public recordings.

- 2026-12-18, @saadshahd/really 0.1.0, revision 6: added custom endpoint support (`baseURL`, `apiKey`, `headers`, function secrets and `<VENDOR>_BASE_URL` fallback) to `core` section 1.
  Task: send a provider's calls to a proxy, gateway or own server.
- 2026-12-18, @saadshahd/really 0.1.0, revision 7: removed `budget`, `spentUsd`, the `SpendCap` error and the `capUsd` argument of `open` (now `open(id, source, endpoint)`) from `core`; the spend cap lives in `lab/budget.ts`.
  Task: none new; a breaking change for 0.2.0.

- 2026-12-19, @saadshahd/really 0.2.0, revision 8: added `tokenHelper` to the endpoint in `core` section 1.
  Task: reach a gateway that signs in with a token command, with fixed headers beside it.

## Decisions

- One skill: the four tasks share one model (decision → plan → run), so an agent needs them together.
- The CLI prints skills (`really skills get core`); Intent authors and validates them.
- Recordings match exact questions and input, so the skill sends agents to `warden` and `style` in `lab/decisions.ts` and to inputs in `lab/cases`.
- The backfill stays in `core`: it is one more case set and one command, not a task an agent finds on its own.
- The skill teaches moves first and shows the core under each, because the bar asks for a gate built both ways.

## Checks

- A fresh subagent given only `really skills get core` builds the warden gate with `gate` and again with core alone; both run on the recordings.

## Remaining

- A skill for calibration (`fit`) once labelled transcript cases exist.
