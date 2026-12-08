import { describe, expect, it, vi } from "vitest";
import {
  createResilientGuard,
  extractJson,
  GuardAggregateError,
  GuardTimeoutError,
  GuardValidationError,
  type AttemptEvent,
} from "../src/index.js";

interface SentimentResult {
  sentiment: "positive" | "negative" | "neutral";
  score: number;
}

const sentimentSafeParser = {
  safeParse(input: unknown) {
    if (
      typeof input === "object" &&
      input !== null &&
      "sentiment" in input &&
      "score" in input &&
      (input.sentiment === "positive" ||
        input.sentiment === "negative" ||
        input.sentiment === "neutral") &&
      typeof input.score === "number"
    ) {
      return { success: true as const, data: input as SentimentResult };
    }
    return { success: false as const, error: new Error("Invalid sentiment payload") };
  },
};

describe("extractJson", () => {
  it("parses direct JSON objects and arrays", () => {
    expect(extractJson('{"ok":true}')).toEqual({ ok: true });
    expect(extractJson("[1, 2, 3]")).toEqual([1, 2, 3]);
  });

  it("extracts JSON from markdown code fences and surrounding prose", () => {
    const raw = `Sure! Here is the structured output:\n\n\`\`\`json\n{"sentiment": "positive", "score": 0.95}\n\`\`\`\n\nLet me know if you need anything else.`;
    expect(extractJson(raw)).toEqual({ sentiment: "positive", score: 0.95 });
  });

  it("handles braces inside string literals when extracting from prose", () => {
    const raw = `Result: {"text": "hello {world} \\"}", "count": 2} done.`;
    expect(extractJson(raw)).toEqual({ text: 'hello {world} "}', count: 2 });
  });

  it("throws SyntaxError when no valid JSON is present", () => {
    expect(() => extractJson("No JSON here at all")).toThrow(SyntaxError);
  });
});

describe("createResilientGuard", () => {
  it("succeeds on the happy path with safeParse, parse, and function validators", async () => {
    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        {
          name: "gpt-4o",
          call: async () => '{"sentiment":"positive","score":0.9}',
        },
      ],
      validator: sentimentSafeParser,
    });

    const result = await guard("Great product!");
    expect(result.data).toEqual({ sentiment: "positive", score: 0.9 });
    expect(result.modelName).toBe("gpt-4o");
    expect(result.attempts).toBe(1);
    expect(result.fallbackUsed).toBe(false);

    const throwingValidatorGuard = createResilientGuard<string, { id: number }>({
      providers: [{ name: "claude", call: async () => '{"id": 42}' }],
      validator: {
        parse(input: unknown) {
          if (typeof input === "object" && input !== null && "id" in input && typeof input.id === "number") {
            return { id: input.id };
          }
          throw new Error("Missing numeric id");
        },
      },
    });
    const res2 = await throwingValidatorGuard("get id");
    expect(res2.data).toEqual({ id: 42 });

    const fnValidatorGuard = createResilientGuard<string, { ok: boolean }>({
      providers: [{ name: "gemini", call: async () => '{"ok": true}' }],
      validator: (input: unknown) => input as { ok: boolean },
    });
    const res3 = await fnValidatorGuard("check");
    expect(res3.data).toEqual({ ok: true });
  });

  it("extracts JSON from markdown fences in LLM output", async () => {
    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        {
          name: "primary",
          call: async () => 'Here you go:\n```json\n{"sentiment":"neutral","score":0.5}\n```',
        },
      ],
      validator: sentimentSafeParser,
    });

    const result = await guard("Okayish");
    expect(result.data).toEqual({ sentiment: "neutral", score: 0.5 });
  });

  it("retries on schema validation failure and succeeds on subsequent attempt", async () => {
    let calls = 0;
    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        {
          name: "primary",
          call: async () => {
            calls++;
            if (calls === 1) return '{"sentiment":"unknown","score":"bad"}';
            return '{"sentiment":"positive","score":0.88}';
          },
        },
      ],
      validator: sentimentSafeParser,
      retries: { maxRetries: 1, baseDelayMs: 5, jitter: false },
    });

    const result = await guard("Nice!");
    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(result.data).toEqual({ sentiment: "positive", score: 0.88 });
  });

  it("falls back to secondary provider when primary exhausts retries", async () => {
    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        {
          name: "primary",
          call: async () => "not valid json",
        },
        {
          name: "secondary",
          call: async () => '{"sentiment":"negative","score":0.1}',
        },
      ],
      validator: sentimentSafeParser,
      retries: { maxRetries: 1, baseDelayMs: 5, jitter: false },
    });

    const result = await guard("Terrible");
    expect(result.modelName).toBe("secondary");
    expect(result.attempts).toBe(3);
    expect(result.fallbackUsed).toBe(false);
    expect(result.data).toEqual({ sentiment: "negative", score: 0.1 });
  });

  it("aborts timed-out providers via AbortController and falls back", async () => {
    let signalAborted = false;
    const events: AttemptEvent[] = [];

    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        {
          name: "slow-model",
          timeoutMs: 25,
          call: (_input, { signal }) =>
            new Promise((resolve) => {
              signal.addEventListener("abort", () => {
                signalAborted = true;
              });
              setTimeout(() => resolve('{"sentiment":"positive","score":1}'), 200);
            }),
        },
        {
          name: "fast-model",
          call: async () => '{"sentiment":"neutral","score":0.5}',
        },
      ],
      validator: sentimentSafeParser,
      onAttempt: (event) => events.push(event),
    });

    const result = await guard("test");
    expect(signalAborted).toBe(true);
    expect(result.modelName).toBe("fast-model");
    expect(events[0]?.error).toBeInstanceOf(GuardTimeoutError);
  });

  it("returns fallbackValue when all providers fail", async () => {
    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        {
          name: "p1",
          call: async () => {
            throw new Error("Rate limit");
          },
        },
        {
          name: "p2",
          call: async () => '{"invalid":true}',
        },
      ],
      validator: sentimentSafeParser,
      fallbackValue: { sentiment: "neutral", score: 0 },
    });

    const result = await guard("hello");
    expect(result.fallbackUsed).toBe(true);
    expect(result.modelName).toBe("fallback");
    expect(result.attempts).toBe(2);
    expect(result.data).toEqual({ sentiment: "neutral", score: 0 });
  });

  it("emits telemetry events via onAttempt", async () => {
    const onAttempt = vi.fn();
    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        { name: "m1", call: async () => "bad" },
        { name: "m2", call: async () => '{"sentiment":"positive","score":0.99}' },
      ],
      validator: sentimentSafeParser,
      onAttempt,
    });

    await guard("hi");
    expect(onAttempt).toHaveBeenCalledTimes(2);
    expect(onAttempt.mock.calls[0]?.[0]).toMatchObject({
      modelName: "m1",
      providerIndex: 0,
      attempt: 1,
      status: "failure",
    });
    expect(onAttempt.mock.calls[0]?.[0].error).toBeInstanceOf(GuardValidationError);
    expect(onAttempt.mock.calls[1]?.[0]).toMatchObject({
      modelName: "m2",
      providerIndex: 1,
      attempt: 1,
      status: "success",
    });
  });

  it("throws GuardAggregateError with all attempt errors when no fallbackValue is set", async () => {
    const guard = createResilientGuard<string, SentimentResult>({
      providers: [
        {
          name: "m1",
          call: async () => {
            throw new Error("Network down");
          },
        },
        {
          name: "m2",
          call: async () => '{"sentiment":"bad"}',
        },
      ],
      validator: sentimentSafeParser,
    });

    let caught: unknown;
    try {
      await guard("hello");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(GuardAggregateError);
    const agg = caught as GuardAggregateError;
    expect(agg.errors).toHaveLength(2);
    expect(agg.errors[0]?.message).toBe("Network down");
    expect(agg.errors[1]).toBeInstanceOf(GuardValidationError);
  });

  it("supports plain-text validation when extractJson is false", async () => {
    const guard = createResilientGuard<string, string>({
      providers: [{ name: "text-model", call: async () => "  hello world  " }],
      extractJson: false,
      validator: (input) => {
        if (typeof input !== "string" || input.trim().length === 0) {
          throw new Error("Expected non-empty string");
        }
        return input.trim();
      },
    });

    const result = await guard("say hi");
    expect(result.data).toBe("hello world");
  });
});
