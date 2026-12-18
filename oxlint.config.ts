import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  // pnpm typecheck runs the pinned TypeScript; the preset's tsrs check would repeat it.
  options: { typeCheck: false },
  ignorePatterns: [...cloudflare.ignorePatterns, "dist/**"],
  rules: {
    // Off at adoption; each gets its own commit.
    curly: "off",
    "import/consistent-type-specifier-style": "off",
    "typescript/no-unsafe-type-assertion": "off",
    "typescript/no-unsafe-member-access": "off",
    "typescript/no-explicit-any": "off",
    "typescript/no-unsafe-argument": "off",
    "typescript/no-unnecessary-type-assertion": "off",
    "typescript/no-non-null-assertion": "off",
    "import/no-namespace": "off",
    "typescript/no-unsafe-return": "off",
    "typescript/no-unsafe-assignment": "off",
    "quality/no-unsafe-dictionary-type": "off",
    "unicorn/consistent-function-scoping": "off",
    "react-hooks/rules-of-hooks": "off",
    "no-console": "off",
    "quality/no-array-filter-map": "off",
    "unicorn/numeric-separators-style": "off",
    "typescript/no-unsafe-call": "off",
    "unicorn/prefer-at": "off",
    "unicorn/catch-error-name": "off",
    "unicorn/prefer-import-meta-properties": "off",
    "quality/no-unknown-returns": "off",
    "quality/no-chained-type-assertions": "off",
    "typescript/no-misused-spread": "off",
  },
});
