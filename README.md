# @saadshahd/really

Declare agent decisions in code and run them on decision models.

A decision is data: named questions about one input. A model answers it with
odds per outcome, plus cost and latency. Moves such as `gate`, `pick` and
`rank` turn those odds into one outcome; the core (`decide`, `score`,
`route`, `cascade`, `jury`, `budget`, `replay`) builds the rest.

```sh
npm install @saadshahd/really
```

```ts
import { gate, open } from "@saadshahd/really"

const model = open("typesafe/jev-latest", { from: "live" })
const result = await gate(model, { command: "rm -rf build" }, {
  destructive: "Deletes or overwrites data",
})
result.outcome // "act" | "ask" | "deny"
```

Live calls stop at a $5 total, kept in `.really/spend.jsonl`. The CLI prints
the full guide for agents:

```sh
npx @saadshahd/really skills get core
```

## Licence

MIT, in `LICENSE`. Dependency licences are in `THIRD_PARTY_NOTICES.md`.
