# @saadshahd/really

Declare agent decisions in code and run them on decision models.

A decision is data: named questions about one input. A model answers it with
odds per outcome, plus cost and latency. Moves such as `gate`, `pick` and
`rank` turn those odds into one outcome; the core (`decide`, `score`,
`route`, `cascade`, `jury`, `replay`) builds the rest.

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

The SDK sets no spend limit. The CLI prints the full guide for agents:

```sh
npx @saadshahd/really skills get core
```

## Send calls somewhere else

The model id picks the protocol and the price. A second argument picks where
calls go and how they sign in, for every provider:

```ts
import { model } from "@saadshahd/really"

const live = model("openai/gpt-test", {
  baseURL: "https://proxy.example.com/openai/v1",
  apiKey: () => readFreshToken(), // run before every call
  headers: { "x-team": "search" },
})
```

| Case | Set |
| --- | --- |
| A proxy or gateway in front of a provider | `baseURL`, and `headers` it needs |
| A token that expires | `apiKey` as a function; it runs before each call |
| A server that wants its own auth header | `headers: { authorization: ... }`; it replaces the key |
| A gateway that hands out short-lived tokens through a command | `tokenHelper`; see below |
| A self-hosted server with no auth | `baseURL` alone; no key is sent |

A gateway that signs you in with a command, such as `gcloud auth print-access-token`,
takes a `tokenHelper`. The command runs without a shell; its output is the token.
`really` keeps the token for `lifetimeMs`, runs the command again when that ends,
and once more, then retries the call once, when the gateway answers 401:

```ts
const live = model("openai/gpt-test", {
  baseURL: "https://gateway.example.com/openai/v1",
  headers: { "x-team": "search" },
  tokenHelper: {
    command: "gateway-login",
    args: ["print-token"],
    lifetimeMs: 50 * 60_000, // set below the token's real life
    // header: "x-gateway-token", prefix: "" for a header that takes the token raw
  },
})
```

The token goes in `authorization` as `Bearer <token>` unless you name a `header`;
a named header gets the raw token unless you set a `prefix`. The helper's token
replaces the key and any header of the same name. A command that fails, prints
nothing or runs past 30 seconds fails the call.

Each field falls back to the environment: `<VENDOR>_BASE_URL` (such as
`OPENAI_BASE_URL`), then the provider's key variable. A key is needed only at
the provider's own URL. A `baseURL` with a query or fragment fails loud.
`open(id, source, endpoint)` takes the same endpoint. Cost is still the
model id's list price, whatever the endpoint charges.

## Licence

MIT, in `LICENSE`. Dependency licences are in `THIRD_PARTY_NOTICES.md`.
