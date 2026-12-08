import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  assertHmacSignature,
  createMemoryIdempotencyStore,
  createWebhookGuard,
  verifyHmacSignature,
  WebhookReplayError,
  WebhookSignatureError,
} from "../src/index.js";

function sign(payload: string, secret: string, algorithm = "sha256", prefix = ""): string {
  return prefix + createHmac(algorithm, secret).update(payload).digest("hex");
}

describe("verifyHmacSignature & assertHmacSignature", () => {
  const secret = "whsec_test_secret";
  const payload = JSON.stringify({ id: "evt_123", amount: 5000 });

  it("verifies a valid HMAC signature with optional prefix", () => {
    const signature = sign(payload, secret, "sha256", "sha256=");
    expect(
      verifyHmacSignature({
        payload,
        signature,
        secret,
        prefix: "sha256=",
      }),
    ).toBe(true);
  });

  it("rejects tampered payloads and mismatched signatures", () => {
    const signature = sign(payload, secret);
    expect(
      verifyHmacSignature({
        payload: '{"id":"evt_123","amount":9999}',
        signature,
        secret,
      }),
    ).toBe(false);

    expect(() =>
      assertHmacSignature({
        payload: '{"id":"evt_123","amount":9999}',
        signature,
        secret,
      }),
    ).toThrow(WebhookSignatureError);
  });

  it("enforces replay tolerance window when timestamp and toleranceSeconds are provided", () => {
    const signature = sign(payload, secret);

    expect(
      verifyHmacSignature({
        payload,
        signature,
        secret,
        timestamp: 1000,
        nowSeconds: 1100,
        toleranceSeconds: 300,
      }),
    ).toBe(true);

    let caught: unknown;
    try {
      assertHmacSignature({
        payload,
        signature,
        secret,
        timestamp: 1000,
        nowSeconds: 1500,
        toleranceSeconds: 300,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(WebhookSignatureError);
    expect((caught as WebhookSignatureError).reason).toBe("expired");
  });
});

describe("createWebhookGuard", () => {
  const secret = "whsec_guard_secret";

  it("executes handler once and returns cached result on duplicate event replay", async () => {
    const store = createMemoryIdempotencyStore();
    const guard = createWebhookGuard({ secret, store });
    const handler = vi.fn(async () => ({ fulfilled: true, orderId: "ord_1" }));

    const payload = JSON.stringify({ id: "evt_1" });
    const signature = sign(payload, secret);

    const first = await guard({ eventId: "evt_1", payload, signature, handler });
    const second = await guard({ eventId: "evt_1", payload, signature, handler });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(first).toEqual({
      eventId: "evt_1",
      replayed: false,
      result: { fulfilled: true, orderId: "ord_1" },
    });
    expect(second).toEqual({
      eventId: "evt_1",
      replayed: true,
      result: { fulfilled: true, orderId: "ord_1" },
    });
  });

  it("blocks concurrent duplicate requests with WebhookReplayError", async () => {
    const store = createMemoryIdempotencyStore();
    const guard = createWebhookGuard({ secret, store });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const payload = JSON.stringify({ id: "evt_concurrent" });
    const signature = sign(payload, secret);

    const firstPromise = guard({
      eventId: "evt_concurrent",
      payload,
      signature,
      handler: async () => {
        await gate;
        return "ok";
      },
    });

    await expect(
      guard({
        eventId: "evt_concurrent",
        payload,
        signature,
        handler: async () => "should-not-run",
      }),
    ).rejects.toThrow(WebhookReplayError);

    release();
    const first = await firstPromise;
    expect(first.result).toBe("ok");
  });

  it("cleans up the in-flight lock on handler failure so retries succeed", async () => {
    const store = createMemoryIdempotencyStore();
    const guard = createWebhookGuard({ secret, store });

    const payload = JSON.stringify({ id: "evt_retry" });
    const signature = sign(payload, secret);

    await expect(
      guard({
        eventId: "evt_retry",
        payload,
        signature,
        handler: async () => {
          throw new Error("Transient DB error");
        },
      }),
    ).rejects.toThrow("Transient DB error");

    const retry = await guard({
      eventId: "evt_retry",
      payload,
      signature,
      handler: async () => ({ recovered: true }),
    });

    expect(retry.replayed).toBe(false);
    expect(retry.result).toEqual({ recovered: true });
  });

  it("supports verifySignature: false for pre-verified pipelines and TTL expiration", async () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryIdempotencyStore();
      const guard = createWebhookGuard({
        secret,
        store,
        ttlMs: 1_000,
        verifySignature: false,
      });

      const handler = vi.fn(async () => "done");
      await guard({ eventId: "evt_ttl", payload: "{}", handler });
      await guard({ eventId: "evt_ttl", payload: "{}", handler });
      expect(handler).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1_001);
      await guard({ eventId: "evt_ttl", payload: "{}", handler });
      expect(handler).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
