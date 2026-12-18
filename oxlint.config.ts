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
  ],
  rules: {
    // Off at adoption; each gets its own commit.
    "typescript/no-unsafe-type-assertion": "off",
    "typescript/no-unsafe-member-access": "off",
    "typescript/no-explicit-any": "off",
    "typescript/no-unsafe-argument": "off",
    "typescript/no-non-null-assertion": "off",
    "typescript/no-unsafe-return": "off",
    "typescript/no-unsafe-assignment": "off",
    "quality/no-unsafe-dictionary-type": "off",
    "typescript/no-unsafe-call": "off",
    "quality/no-unknown-returns": "off",
    "quality/no-chained-type-assertions": "off",
    "typescript/no-misused-spread": "off",
    // No React here; the rule reads any function named use as a hook.
    "react-hooks/rules-of-hooks": "off",
    // Arrays here hold tens of items; filter then map reads clearest.
    "quality/no-array-filter-map": "off",
    // A helper used in one function stays beside that use.
    "unicorn/consistent-function-scoping": "off",
  },
});
