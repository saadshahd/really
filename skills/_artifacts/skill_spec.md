# really skill spec

## Coverage and batch history

- 2026-12-17, really 0.0.0: authored `core` (domain `decisions`) from src/ and lab/.
  Tasks: declare a decision; compose a gate, cascade, jury or ranking; run live or from fixtures; add a lab pattern.

- 2026-12-17, really 0.0.0, revision 2: rewrote `core` for the approved Work order revision 7 (Hickey core plus seven helpers; no plan tree, no map).
  Tasks: helpers first, then the core expansion each helper prints; recordings replace the HTTP tape.

## Decisions

- One skill: the four tasks share one model (decision → plan → run), so an agent needs them together.
- The CLI prints skills (`really skills get core`); Intent authors and validates them.
- Recordings match exact questions and input, so the skill sends agents to `warden` and `style` in `lab/decisions.ts` and to inputs in `lab/cases`.
- The skill teaches helpers first and shows the core under each, because the bar asks for a gate built both ways.

## Checks

- A fresh subagent given only `really skills get core` builds the warden gate with `gate` and again with core alone; both run on the recordings.

## Remaining

- A skill for calibration (`fit`) once labelled transcript cases exist.
