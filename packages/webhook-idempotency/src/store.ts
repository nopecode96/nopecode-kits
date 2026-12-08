export type IdempotencyStatus = "in_flight" | "completed";

export interface IdempotencyRecord<TResult = unknown> {
  status: IdempotencyStatus;
  result?: TResult;
  expiresAt: number;
}

export interface IdempotencyStore {
  get: (key: string) => Promise<IdempotencyRecord | null> | IdempotencyRecord | null;
  set: (key: string, record: IdempotencyRecord, ttlMs: number) => Promise<void> | void;
  delete: (key: string) => Promise<void> | void;
}

/**
 * Creates a lightweight in-memory `IdempotencyStore` with lazy TTL expiration.
 * Suitable for single-instance processes and tests; use Redis/Postgres in distributed deployments.
 */
export function createMemoryIdempotencyStore(): IdempotencyStore {
  const entries = new Map<string, IdempotencyRecord>();

  return {
    get(key: string): IdempotencyRecord | null {
      const record = entries.get(key);
      if (!record) return null;

      if (record.expiresAt <= Date.now()) {
        entries.delete(key);
        return null;
      }

      return record;
    },

    set(key: string, record: IdempotencyRecord, ttlMs: number): void {
      entries.set(key, {
        ...record,
        expiresAt: Date.now() + Math.max(0, ttlMs),
      });
    },

    delete(key: string): void {
      entries.delete(key);
    },
  };
}
