import { assertHmacSignature, type HmacAlgorithm } from "./signature.js";
import { createMemoryIdempotencyStore, type IdempotencyStore } from "./store.js";

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export class WebhookReplayError extends Error {
  readonly eventId: string;

  constructor(eventId: string, message?: string) {
    super(message ?? `Webhook event "${eventId}" is currently being processed`);
    this.name = "WebhookReplayError";
    this.eventId = eventId;
  }
}

export interface WebhookGuardOptions {
  secret: string | Uint8Array;
  store?: IdempotencyStore;
  ttlMs?: number;
  algorithm?: HmacAlgorithm;
  prefix?: string;
  toleranceSeconds?: number;
  verifySignature?: boolean;
}

export interface WebhookExecutionInput<TResult> {
  eventId: string;
  payload: string | Uint8Array;
  signature?: string;
  timestamp?: number | string;
  nowSeconds?: number;
  handler: () => Promise<TResult> | TResult;
}

export interface WebhookExecutionResult<TResult> {
  eventId: string;
  replayed: boolean;
  result: TResult;
}

/**
 * Creates a deterministic webhook guard that verifies HMAC signatures, enforces
 * idempotency with an in-flight lock, caches completed results, and cleans up locks on errors.
 */
export function createWebhookGuard(
  options: WebhookGuardOptions,
): <TResult>(input: WebhookExecutionInput<TResult>) => Promise<WebhookExecutionResult<TResult>> {
  const store = options.store ?? createMemoryIdempotencyStore();
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const shouldVerify = options.verifySignature ?? true;
  const localLocks = new Set<string>();

  return async <TResult>(
    input: WebhookExecutionInput<TResult>,
  ): Promise<WebhookExecutionResult<TResult>> => {
    const { eventId, payload, signature = "", timestamp, nowSeconds, handler } = input;

    if (!eventId || eventId.trim().length === 0) {
      throw new Error("Webhook eventId must be a non-empty string");
    }

    if (shouldVerify) {
      assertHmacSignature({
        payload,
        signature,
        secret: options.secret,
        algorithm: options.algorithm,
        prefix: options.prefix,
        toleranceSeconds: options.toleranceSeconds,
        timestamp,
        nowSeconds,
      });
    }

    if (localLocks.has(eventId)) {
      throw new WebhookReplayError(eventId);
    }

    localLocks.add(eventId);
    try {
      const existing = await store.get(eventId);
      if (existing && existing.expiresAt > Date.now()) {
        if (existing.status === "completed") {
          return {
            eventId,
            replayed: true,
            result: existing.result as TResult,
          };
        }
        throw new WebhookReplayError(eventId);
      }

      await store.set(
        eventId,
        {
          status: "in_flight",
          expiresAt: Date.now() + ttlMs,
        },
        ttlMs,
      );

      try {
        const result = await handler();
        await store.set(
          eventId,
          {
            status: "completed",
            result,
            expiresAt: Date.now() + ttlMs,
          },
          ttlMs,
        );

        return {
          eventId,
          replayed: false,
          result,
        };
      } catch (err) {
        await store.delete(eventId);
        throw err;
      }
    } finally {
      localLocks.delete(eventId);
    }
  };
}
