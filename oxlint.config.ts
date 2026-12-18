import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  // pnpm typecheck runs the pinned TypeScript; the preset's tsrs check would repeat it.
  options: { typeCheck: false },
  ignorePatterns: [...cloudflare.ignorePatterns, "dist/**"],
  overrides: [
    {
      // These print their result: the CLI's output, lab reports, hook replies.
      files: ["src/cli.ts", "lab/**", "examples/**"],
      rules: { "no-console": "off" },
    },
    {
      // Effect modules are namespaces; its docs import them with import * as.
      files: ["src/model.ts"],
      rules: { "import/no-namespace": "off" },
    },
    {
      // load imports the module a user names; only its caller knows the export's type.
      files: ["src/cli.ts"],
      rules: { "quality/no-unknown-returns": "off" },
    },
  ],
  rules: {
    // No React here; the rule reads any function named use as a hook.
    "react-hooks/rules-of-hooks": "off",
    // Arrays here hold tens of items; filter then map reads clearest.
    "quality/no-array-filter-map": "off",
    // A helper used in one function stays beside that use.
    "unicorn/consistent-function-scoping": "off",
    // Casts read JSON the repo wrote (cases, fixtures, ledger, hook input) or
    // narrow a generic the compiler cannot follow, such as Answer<Qs> from a
    // Model. Turning this on needs a parse step for each JSON record.
    "typescript/no-unsafe-type-assertion": "off",
  },
});
