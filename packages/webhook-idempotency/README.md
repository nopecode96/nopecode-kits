# webhook-idempotency

**Money and signatures stay deterministic.**

Zero-dependency TypeScript webhook guardrails: constant-time HMAC signature verification, replay-window timestamp checks, in-flight locking against concurrent duplicate deliveries, cached idempotent responses, and automatic lock rollback on transient errors.

## Install

```bash
npm install webhook-idempotency
# or
pnpm add webhook-idempotency
```

## Quick Start (Next.js App Router / Node.js)

```ts
import { createMemoryIdempotencyStore, createWebhookGuard } from "webhook-idempotency";

const guard = createWebhookGuard({
  secret: process.env.WEBHOOK_SECRET!,
  store: createMemoryIdempotencyStore(),
  prefix: "sha256=",
  toleranceSeconds: 300,
  ttlMs: 24 * 60 * 60 * 1000,
});

export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text();
  const signature = req.headers.get("x-webhook-signature") ?? "";
  const timestamp = req.headers.get("x-webhook-timestamp") ?? undefined;
  const event = JSON.parse(rawBody) as { id: string; orderId: string };

  const outcome = await guard({
    eventId: event.id,
    payload: rawBody,
    signature,
    timestamp,
    handler: async () => {
      await fulfillOrder(event.orderId);
      return { status: "fulfilled" };
    },
  });

  return Response.json(outcome);
}
```

## Redis Store Adapter Example

Plug in any distributed store (Redis, Postgres, DynamoDB) by implementing `IdempotencyStore`:

```ts
import type { IdempotencyRecord, IdempotencyStore } from "webhook-idempotency";

export function createRedisIdempotencyStore(redis: {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string, mode: "PX", ttlMs: number) => Promise<unknown>;
  del: (key: string) => Promise<unknown>;
}): IdempotencyStore {
  const prefix = "webhook:idemp:";

  return {
    async get(key) {
      const raw = await redis.get(prefix + key);
      return raw ? (JSON.parse(raw) as IdempotencyRecord) : null;
    },
    async set(key, record, ttlMs) {
      await redis.set(prefix + key, JSON.stringify(record), "PX", ttlMs);
    },
    async delete(key) {
      await redis.del(prefix + key);
    },
  };
}
```

## API Reference

| Export | Kind | Description |
| --- | --- | --- |
| `createWebhookGuard(options)` | Function | Returns an async guard that verifies HMAC, enforces idempotency, and caches results. |
| `verifyHmacSignature(options)` | Function | Constant-time HMAC verification returning `boolean`. |
| `assertHmacSignature(options)` | Function | Constant-time HMAC verification throwing `WebhookSignatureError` on failure. |
| `createMemoryIdempotencyStore()` | Function | Built-in in-memory `IdempotencyStore` with lazy TTL expiration. |
| `WebhookSignatureError` | Error | Thrown when signature is `missing`, `malformed`, `mismatch`, or `expired`. |
| `WebhookReplayError` | Error | Thrown when an identical `eventId` is currently `in_flight`. |
