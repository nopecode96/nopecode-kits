# resilient-llm-guard

**AI in the loop, deterministic core.**

Zero-dependency TypeScript guardrails for LLM outputs: sequential multi-model fallback chains, per-provider `AbortController` timeouts, retries with exponential backoff and jitter, automatic JSON extraction from markdown/prose, strict schema validation, telemetry hooks, and graceful fallback degradation.

## Install

```bash
npm install resilient-llm-guard
# or
pnpm add resilient-llm-guard
```

## Quick Start (with Zod)

```ts
import { z } from "zod";
import { createResilientGuard } from "resilient-llm-guard";

const ClassificationSchema = z.object({
  category: z.enum(["billing", "technical", "general"]),
  confidence: z.number().min(0).max(1),
});

const classifyTicket = createResilientGuard({
  providers: [
    {
      name: "gpt-4o-mini",
      timeoutMs: 4000,
      call: async (prompt, { signal }) => {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          signal,
          // ...
        });
        const json = await res.json();
        return json.choices[0].message.content;
      },
    },
    {
      name: "claude-3-5-haiku",
      timeoutMs: 6000,
      call: async (prompt, { signal }) => callAnthropic(prompt, signal),
    },
  ],
  validator: ClassificationSchema,
  retries: { maxRetries: 1, baseDelayMs: 200, jitter: true },
  fallbackValue: { category: "general", confidence: 0 },
  onAttempt: (event) => {
    console.log(event.modelName, event.status, `${event.durationMs}ms`);
  },
});

const result = await classifyTicket("My invoice has a duplicate charge.");
// result.data -> { category: "billing", confidence: 0.96 }
```

## Custom Validator (No Schema Library Required)

`validator` accepts any `{ safeParse }`, `{ parse }`, or plain validation function:

```ts
import { createResilientGuard } from "resilient-llm-guard";

const guard = createResilientGuard<string, { ok: boolean }>({
  providers: [{ name: "local-llm", call: async (p) => callLocal(p) }],
  validator: (input) => {
    if (typeof input === "object" && input !== null && "ok" in input && typeof input.ok === "boolean") {
      return { ok: input.ok };
    }
    throw new Error("Expected { ok: boolean }");
  },
});
```

## API Reference

| Export | Kind | Description |
| --- | --- | --- |
| `createResilientGuard(options)` | Function | Returns an async guard `(input, callOptions?) => Promise<GuardResult<TOutput>>`. |
| `extractJson(raw)` | Function | Extracts and parses the first valid JSON object or array from markdown fences or prose. |
| `GuardTimeoutError` | Error | Thrown/recorded when a provider exceeds its `timeoutMs`. |
| `GuardValidationError` | Error | Thrown/recorded when JSON extraction or schema validation fails. |
| `GuardAggregateError` | Error | Thrown when all providers and retries fail and no `fallbackValue` is configured. |

### `GuardOptions<TInput, TOutput>`

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `providers` | `ModelProvider<TInput>[]` | required | Ordered list of model providers to try sequentially. |
| `validator` | `Validator<TOutput>` | required | `{ safeParse }`, `{ parse }`, or validator function. |
| `timeoutMs` | `number` | `undefined` | Default per-attempt timeout in ms (overridable per provider). |
| `retries` | `number \| RetryOptions` | `0` | Retries per provider with exponential backoff + optional jitter. |
| `extractJson` | `boolean` | `true` | Extracts JSON from markdown/prose before calling `validator`. |
| `fallbackValue` | `TOutput` | `undefined` | Returned with `fallbackUsed: true` if all attempts fail. |
| `onAttempt` | `(event: AttemptEvent) => void` | `undefined` | Telemetry hook invoked after each provider attempt. |
