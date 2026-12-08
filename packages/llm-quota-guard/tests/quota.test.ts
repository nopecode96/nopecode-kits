import { describe, expect, it, vi } from "vitest";
import {
  createMemoryQuotaStore,
  createQuotaGuard,
  estimateTokenCost,
  estimateTokensFromText,
  QuotaExceededError,
  type ThresholdWarningEvent,
} from "../src/index.js";

describe("estimator helpers", () => {
  it("estimates tokens from text and computes token cost", () => {
    expect(estimateTokensFromText("")).toBe(0);
    expect(estimateTokensFromText("Hello world!")).toBe(3);

    const cost = estimateTokenCost({
      inputTokens: 2000,
      outputTokens: 500,
      inputCostPer1k: 0.0015,
      outputCostPer1k: 0.002,
    });
    expect(cost).toBeCloseTo(0.004, 6);
  });
});

describe("createQuotaGuard", () => {
  it("enforces request limits and throws QuotaExceededError with metadata", async () => {
    const guard = createQuotaGuard({
      store: createMemoryQuotaStore(),
      windowMs: 60_000,
      maxRequestsPerWindow: 2,
    });

    await guard.checkAndConsume("user_1");
    await guard.checkAndConsume("user_1");

    let caught: unknown;
    try {
      await guard.checkAndConsume("user_1");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(QuotaExceededError);
    const err = caught as QuotaExceededError;
    expect(err.subjectId).toBe("user_1");
    expect(err.reason).toBe("requests");
    expect(err.limit).toBe(2);
    expect(err.retryAfterMs).toBeGreaterThan(0);
  });

  it("enforces token and cost caps", async () => {
    const guard = createQuotaGuard({
      store: createMemoryQuotaStore(),
      windowMs: 60_000,
      maxTokensPerWindow: 1000,
      maxCostPerWindow: 0.05,
    });

    await guard.checkAndConsume("org_a", { estimatedTokens: 600, estimatedCost: 0.02 });

    await expect(
      guard.checkAndConsume("org_a", { estimatedTokens: 500, estimatedCost: 0.01 }),
    ).rejects.toThrow(QuotaExceededError);

    await expect(
      guard.checkAndConsume("org_a", { estimatedTokens: 100, estimatedCost: 0.04 }),
    ).rejects.toThrow(QuotaExceededError);
  });

  it("fires onThresholdWarning when usage crosses warningThreshold", async () => {
    const warnings: ThresholdWarningEvent[] = [];
    const guard = createQuotaGuard({
      store: createMemoryQuotaStore(),
      windowMs: 60_000,
      maxTokensPerWindow: 1000,
      warningThreshold: 0.8,
      onThresholdWarning: (event) => warnings.push(event),
    });

    await guard.checkAndConsume("user_warn", { estimatedTokens: 500 });
    expect(warnings).toHaveLength(0);

    await guard.checkAndConsume("user_warn", { estimatedTokens: 350 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      subjectId: "user_warn",
      metric: "tokens",
      limit: 1000,
    });
    expect(warnings[0]?.ratio).toBeCloseTo(0.85, 4);
  });

  it("reconciles estimated usage with actual LLM usage metadata", async () => {
    const store = createMemoryQuotaStore();
    const guard = createQuotaGuard({
      store,
      windowMs: 60_000,
      maxTokensPerWindow: 1000,
    });

    await guard.checkAndConsume("user_rec", { estimatedTokens: 400, estimatedCost: 0.02 });
    const adjusted = await guard.reconcile("user_rec", {
      estimatedTokens: 400,
      actualTokens: 250,
      estimatedCost: 0.02,
      actualCost: 0.012,
    });

    expect(adjusted.tokens).toBe(250);
    expect(adjusted.cost).toBeCloseTo(0.012, 6);
  });

  it("resets usage automatically after windowMs expires", async () => {
    vi.useFakeTimers();
    try {
      const guard = createQuotaGuard({
        store: createMemoryQuotaStore(),
        windowMs: 10_000,
        maxRequestsPerWindow: 1,
      });

      await guard.checkAndConsume("user_ttl");
      await expect(guard.checkAndConsume("user_ttl")).rejects.toThrow(QuotaExceededError);

      vi.advanceTimersByTime(10_001);
      const reset = await guard.checkAndConsume("user_ttl");
      expect(reset.requests).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
