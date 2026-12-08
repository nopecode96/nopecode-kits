import { createMemoryQuotaStore, type QuotaStore, type QuotaUsage } from "./store.js";

export type QuotaMetric = "requests" | "tokens" | "cost";

export interface QuotaExceededDetails {
  subjectId: string;
  reason: QuotaMetric;
  retryAfterMs: number;
  usage: QuotaUsage;
  limit: number;
}

export class QuotaExceededError extends Error {
  readonly subjectId: string;
  readonly reason: QuotaMetric;
  readonly retryAfterMs: number;
  readonly usage: QuotaUsage;
  readonly limit: number;

  constructor(details: QuotaExceededDetails) {
    super(
      `Quota exceeded for "${details.subjectId}" (${details.reason} limit ${details.limit}); retry after ${details.retryAfterMs}ms`,
    );
    this.name = "QuotaExceededError";
    this.subjectId = details.subjectId;
    this.reason = details.reason;
    this.retryAfterMs = details.retryAfterMs;
    this.usage = details.usage;
    this.limit = details.limit;
  }
}

export interface ThresholdWarningEvent {
  subjectId: string;
  metric: QuotaMetric;
  ratio: number;
  usage: QuotaUsage;
  limit: number;
}

export interface QuotaGuardOptions {
  store?: QuotaStore;
  windowMs: number;
  maxRequestsPerWindow?: number;
  maxTokensPerWindow?: number;
  maxCostPerWindow?: number;
  warningThreshold?: number;
  onThresholdWarning?: (event: ThresholdWarningEvent) => void;
}

export interface ConsumeEstimate {
  estimatedTokens?: number;
  estimatedCost?: number;
}

export interface ReconcileInput {
  estimatedTokens?: number;
  actualTokens?: number;
  estimatedCost?: number;
  actualCost?: number;
}

export interface QuotaGuard {
  checkAndConsume: (subjectId: string, estimate?: ConsumeEstimate) => Promise<QuotaUsage>;
  reconcile: (subjectId: string, actuals: ReconcileInput) => Promise<QuotaUsage>;
}

/**
 * Creates an LLM quota guard that enforces request, token, and cost caps per window,
 * emits threshold warnings, and reconciles estimated vs. actual usage after model calls.
 */
export function createQuotaGuard(options: QuotaGuardOptions): QuotaGuard {
  const store = options.store ?? createMemoryQuotaStore();
  const windowMs = Math.max(1, options.windowMs);
  const warningThreshold = options.warningThreshold ?? 0.8;

  const checkLimit = (
    subjectId: string,
    reason: QuotaMetric,
    projected: number,
    limit: number | undefined,
    usage: QuotaUsage,
  ): void => {
    if (limit === undefined) return;
    if (projected > limit) {
      throw new QuotaExceededError({
        subjectId,
        reason,
        retryAfterMs: Math.max(0, usage.resetAt - Date.now()),
        usage,
        limit,
      });
    }
  };

  const maybeWarn = (
    subjectId: string,
    metric: QuotaMetric,
    value: number,
    limit: number | undefined,
    usage: QuotaUsage,
  ): void => {
    if (!options.onThresholdWarning || limit === undefined || limit <= 0) return;
    const ratio = value / limit;
    if (ratio >= warningThreshold) {
      options.onThresholdWarning({ subjectId, metric, ratio, usage, limit });
    }
  };

  return {
    async checkAndConsume(subjectId: string, estimate?: ConsumeEstimate): Promise<QuotaUsage> {
      const estTokens = Math.max(0, estimate?.estimatedTokens ?? 0);
      const estCost = Math.max(0, estimate?.estimatedCost ?? 0);

      const current = await store.getUsage(subjectId, windowMs);

      checkLimit(subjectId, "requests", current.requests + 1, options.maxRequestsPerWindow, current);
      checkLimit(subjectId, "tokens", current.tokens + estTokens, options.maxTokensPerWindow, current);
      checkLimit(subjectId, "cost", current.cost + estCost, options.maxCostPerWindow, current);

      const updated = await store.incrementUsage(
        subjectId,
        { requests: 1, tokens: estTokens, cost: estCost },
        windowMs,
      );

      maybeWarn(subjectId, "requests", updated.requests, options.maxRequestsPerWindow, updated);
      maybeWarn(subjectId, "tokens", updated.tokens, options.maxTokensPerWindow, updated);
      maybeWarn(subjectId, "cost", updated.cost, options.maxCostPerWindow, updated);

      return updated;
    },

    async reconcile(subjectId: string, actuals: ReconcileInput): Promise<QuotaUsage> {
      const tokenDelta = (actuals.actualTokens ?? 0) - (actuals.estimatedTokens ?? 0);
      const costDelta = (actuals.actualCost ?? 0) - (actuals.estimatedCost ?? 0);

      return store.incrementUsage(
        subjectId,
        { tokens: tokenDelta, cost: costDelta },
        windowMs,
      );
    },
  };
}
