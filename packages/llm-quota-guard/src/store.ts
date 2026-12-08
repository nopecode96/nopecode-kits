export interface QuotaUsage {
  requests: number;
  tokens: number;
  cost: number;
  resetAt: number;
}

export interface QuotaIncrement {
  requests?: number;
  tokens?: number;
  cost?: number;
}

export interface QuotaStore {
  getUsage: (subjectId: string, windowMs: number) => Promise<QuotaUsage>;
  incrementUsage: (
    subjectId: string,
    delta: QuotaIncrement,
    windowMs: number,
  ) => Promise<QuotaUsage>;
}

/**
 * Creates an in-memory `QuotaStore` with fixed-window expiration.
 * Suitable for single-instance servers and tests; use Redis or Postgres in distributed setups.
 */
export function createMemoryQuotaStore(): QuotaStore {
  const buckets = new Map<string, QuotaUsage>();

  const getOrInit = (subjectId: string, windowMs: number): QuotaUsage => {
    const now = Date.now();
    const existing = buckets.get(subjectId);
    if (existing && existing.resetAt > now) {
      return existing;
    }

    const fresh: QuotaUsage = {
      requests: 0,
      tokens: 0,
      cost: 0,
      resetAt: now + Math.max(1, windowMs),
    };
    buckets.set(subjectId, fresh);
    return fresh;
  };

  return {
    async getUsage(subjectId: string, windowMs: number): Promise<QuotaUsage> {
      return { ...getOrInit(subjectId, windowMs) };
    },

    async incrementUsage(
      subjectId: string,
      delta: QuotaIncrement,
      windowMs: number,
    ): Promise<QuotaUsage> {
      const current = getOrInit(subjectId, windowMs);
      const updated: QuotaUsage = {
        requests: Math.max(0, current.requests + (delta.requests ?? 0)),
        tokens: Math.max(0, current.tokens + (delta.tokens ?? 0)),
        cost: Math.max(0, current.cost + (delta.cost ?? 0)),
        resetAt: current.resetAt,
      };
      buckets.set(subjectId, updated);
      return { ...updated };
    },
  };
}
