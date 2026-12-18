# Third-party notices

`dist/` holds only this package's own code. It bundles no third-party code: npm
installs each dependency below as its own package, with its own licence file.

| package | version | licence |
| --- | --- | --- |
| effect | 4.2.1 | MIT |
| @effect/ai-cloudflare | 4.2.1 | MIT |
| @effect/ai-openai | 4.2.1 | MIT |
| @effect/ai-openrouter | 4.2.1 | MIT |
| @effect/ai-typesafe | 4.2.1 | MIT |
| @effect/platform-node | 4.2.1 | MIT |
| @standard-schema/spec | 1.1.0 | MIT |

Their own dependencies are MIT too: @effect/platform-node-shared, redis and
@redis/*, undici, undici-types, ws, @types/node and @types/ws.
`pnpm licenses list --prod` prints the full list.

The lab in the git repo, which npm does not ship, cites its data sources in
`lab/cases/SOURCES.md`.
