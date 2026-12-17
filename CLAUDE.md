@AGENTS.md

## Tools

- Lint TypeScript and run the sound checks: use oxc-project/oxc; run `pnpm exec oxlint --format=json src` first
- Git pre-commit hooks for the sound gates, typecheck and tests: use evilmartians/lefthook; run `pnpm exec lefthook version` first
- Pull public labelled datasets into case files: use huggingface/huggingface_hub; run `hf datasets parquet PolyAI/banking77 --split test --format json` first
