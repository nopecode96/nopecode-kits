import { createHmac, timingSafeEqual } from "node:crypto";

export type HmacAlgorithm = "sha256" | "sha512" | "sha1";

export type SignatureFailureReason = "missing" | "malformed" | "mismatch" | "expired";

export class WebhookSignatureError extends Error {
  readonly reason: SignatureFailureReason;

  constructor(reason: SignatureFailureReason, message: string) {
    super(message);
    this.name = "WebhookSignatureError";
    this.reason = reason;
  }
}

export interface VerifyHmacSignatureOptions {
  payload: string | Uint8Array;
  signature: string;
  secret: string | Uint8Array;
  algorithm?: HmacAlgorithm;
  prefix?: string;
  toleranceSeconds?: number;
  timestamp?: number | string;
  nowSeconds?: number;
}

const HEX_RE = /^[0-9a-f]+$/i;

function parseTimestampSeconds(timestamp: number | string): number | null {
  const numeric = typeof timestamp === "number" ? timestamp : Number(timestamp.trim());
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return numeric;
}

/**
 * Verifies an HMAC webhook signature using constant-time comparison and
 * optional replay-window timestamp tolerance. Throws `WebhookSignatureError` on failure.
 */
export function assertHmacSignature(options: VerifyHmacSignatureOptions): void {
  const {
    payload,
    signature,
    secret,
    algorithm = "sha256",
    prefix = "",
    toleranceSeconds,
    timestamp,
    nowSeconds = Math.floor(Date.now() / 1000),
  } = options;

  if (!signature || signature.trim().length === 0) {
    throw new WebhookSignatureError("missing", "Webhook signature is missing");
  }

  if (toleranceSeconds !== undefined) {
    if (timestamp === undefined) {
      throw new WebhookSignatureError(
        "missing",
        "Webhook timestamp is required when toleranceSeconds is configured",
      );
    }

    const tsSeconds = parseTimestampSeconds(timestamp);
    if (tsSeconds === null) {
      throw new WebhookSignatureError("malformed", "Webhook timestamp is malformed");
    }

    if (Math.abs(nowSeconds - tsSeconds) > toleranceSeconds) {
      throw new WebhookSignatureError(
        "expired",
        `Webhook timestamp is outside the ${toleranceSeconds}s replay tolerance window`,
      );
    }
  }

  let rawHex = signature.trim();
  if (prefix.length > 0) {
    if (!rawHex.startsWith(prefix)) {
      throw new WebhookSignatureError(
        "malformed",
        `Webhook signature does not start with expected prefix "${prefix}"`,
      );
    }
    rawHex = rawHex.slice(prefix.length);
  }

  if (rawHex.length === 0 || rawHex.length % 2 !== 0 || !HEX_RE.test(rawHex)) {
    throw new WebhookSignatureError("malformed", "Webhook signature must be a valid hex string");
  }

  const expectedHex = createHmac(algorithm, secret).update(payload).digest("hex");
  const providedBuf = Buffer.from(rawHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    throw new WebhookSignatureError("mismatch", "Webhook signature verification failed");
  }
}

/**
 * Verifies an HMAC webhook signature using constant-time comparison.
 * Returns `true` when valid, or `false` if missing, malformed, mismatched, or expired.
 */
export function verifyHmacSignature(options: VerifyHmacSignatureOptions): boolean {
  try {
    assertHmacSignature(options);
    return true;
  } catch (err) {
    if (err instanceof WebhookSignatureError) return false;
    throw err;
  }
}
