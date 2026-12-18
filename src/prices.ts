/**
 * List prices in USD per 1M tokens, for providers whose responses report
 * tokens but no cost. OpenRouter reports cost on each response, so it needs no row.
 * `clm/*` models are local/self-hosted and cost $0 when usage.inputTokens is present.
 * Seen 2026-12-17. Sources:
 * - TypeSafe: https://typesafe.ai/pricing (output tokens free)
 * - Cloudflare: https://developers.cloudflare.com/workers-ai/models/clef/ and /clef-flash/ (output tokens free)
 * - OpenAI: https://developers.openai.com/api/docs/pricing (general gpt-6-luna row; no Decisions API row found)
 */
export const pricesSeen = "2026-12-17";

export const prices: Readonly<
  Record<string, { readonly input: number; readonly output: number }>
> = {
  "typesafe/jev-latest": { input: 0.042, output: 0 },
  "typesafe/jev-1.14.0": { input: 0.042, output: 0 },
  "typesafe/jev-1.13.0": { input: 0.042, output: 0 },
  "cloudflare/clef": { input: 0.24, output: 0 },
  "cloudflare/clef-flash": { input: 0.038, output: 0 },
  "openai/gpt-6-luna": { input: 0.1, output: 0.5 },
};

/** Cost of one call: the provider's reported cost, else tokens times the list price, else undefined. */
export const costOf = (
  provider: string,
  usage: {
    readonly inputTokens?: number | undefined;
    readonly outputTokens?: number | undefined;
  },
  reported: number | undefined,
): number | undefined => {
  if (reported !== undefined) {
    return reported;
  }
  if (usage.inputTokens === undefined) {
    return undefined;
  }
  if (provider.startsWith("clm/")) {
    return 0;
  }
  const price = prices[provider];
  if (price === undefined) {
    return undefined;
  }
  return (
    (usage.inputTokens * price.input +
      (usage.outputTokens ?? 0) * price.output) /
    1e6
  );
};
