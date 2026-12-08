# llm-quota-guard

**Keep AI in the loop without blowing your API budget.**

Zero-dependency TypeScript quota guard for LLM endpoints: per-subject request, token, and cost caps, configurable threshold warnings, post-call usage reconciliation, and pluggable `QuotaStore` backends.

## Install

```bash
npm install llm-quota-guard
# or
pnpm add llm-quota-guard
```

## Quick Start (Next.js / OpenAI / Gemini)

```ts
import {
  createMemoryQuotaStore,
  createQuotaGuard,
  estimateTokenCost,
  estimateTokensFromText,
  QuotaExceededError,
} from "llm-quota-guard";

const quota = createQuotaGuard({
  store: createMemoryQuotaStore(),
  windowMs: 60 * 60 * 1000, // 1 hour
  maxRequestsPerWindow: 100,
  maxTokensPerWindow: 250_000,
  maxCostPerWindow: 2.5,
  onThresholdWarning: (event) => {
    console.warn(`Quota at ${Math.round(event.ratio * 100)}% for ${event.subjectId}`);
  },
});

export async function handleChat(userId: string, prompt: string) {
  const estimatedTokens = estimateTokensFromText(prompt) + 500;
  const estimatedCost = estimateTokenCost({
    inputTokens: estimateTokensFromText(prompt),
    outputTokens: 500,
    inputCostPer1k: 0.00015,
    outputCostPer1k: 0.0006,
  });

  try {
    await quota.checkAndConsume(userId, { estimatedTokens, estimatedCost });
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      return { error: "Rate limit exceeded", retryAfterMs: err.retryAfterMs };
    }
    throw err;
  }

  const response = await callModel(prompt);
  await quota.reconcile(userId, {
    estimatedTokens,
    actualTokens: response.usage.totalTokens,
    estimatedCost,
    actualCost: estimateTokenCost({
      inputTokens: response.usage.promptTokens,
      outputTokens: response.usage.completionTokens,
      inputCostPer1k: 0.00015,
      outputCostPer1k: 0.0006,
    }),
  });

  return response;
}
```

## API Reference

| Export | Kind | Description |
| --- | --- | --- |
| `createQuotaGuard(options)` | Function | Returns `{ checkAndConsume, reconcile }` for enforcing and reconciling quotas. |
| `createMemoryQuotaStore()` | Function | Built-in in-memory `QuotaStore` with fixed-window expiration. |
| `estimateTokenCost(input)` | Function | Computes cost from input/output token counts and per-1k rates. |
| `estimateTokensFromText(text)` | Function | Fast ~4 chars/token heuristic for pre-flight estimation. |
| `QuotaExceededError` | Error | Typed error with `subjectId`, `reason`, `retryAfterMs`, `usage`, and `limit`. |
