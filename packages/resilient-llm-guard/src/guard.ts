import { extractJson } from "./json-extract.js";
import type {
  GuardCallOptions,
  GuardOptions,
  GuardResult,
  ModelProvider,
  RetryOptions,
  SafeParseResult,
  Validator,
} from "./types.js";

export class GuardTimeoutError extends Error {
  readonly modelName: string;
  readonly timeoutMs: number;

  constructor(modelName: string, timeoutMs: number) {
    super(`Provider "${modelName}" timed out after ${timeoutMs}ms`);
    this.name = "GuardTimeoutError";
    this.modelName = modelName;
    this.timeoutMs = timeoutMs;
  }
}

export class GuardValidationError extends Error {
  readonly modelName: string;
  readonly rawOutput: string;
  override readonly cause: unknown;

  constructor(modelName: string, rawOutput: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`Validation failed for provider "${modelName}": ${detail}`);
    this.name = "GuardValidationError";
    this.modelName = modelName;
    this.rawOutput = rawOutput;
    this.cause = cause;
  }
}

export class GuardAggregateError extends Error {
  readonly errors: ReadonlyArray<Error>;

  constructor(errors: ReadonlyArray<Error>) {
    const summary = errors.map((err, i) => `[${i + 1}] ${err.message}`).join("; ");
    super(`All ${errors.length} attempt(s) failed: ${summary}`);
    this.name = "GuardAggregateError";
    this.errors = errors;
  }
}

interface NormalizedRetry {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitter: boolean;
}

function normalizeRetry(retries?: number | RetryOptions): NormalizedRetry {
  if (typeof retries === "number") {
    return {
      maxRetries: Math.max(0, retries),
      baseDelayMs: 100,
      maxDelayMs: 5_000,
      jitter: true,
    };
  }

  return {
    maxRetries: Math.max(0, retries?.maxRetries ?? 0),
    baseDelayMs: Math.max(0, retries?.baseDelayMs ?? 100),
    maxDelayMs: Math.max(0, retries?.maxDelayMs ?? 5_000),
    jitter: retries?.jitter ?? true,
  };
}

function computeDelayMs(attempt: number, retry: NormalizedRetry): number {
  const exp = Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** (attempt - 1));
  if (!retry.jitter) return exp;
  return Math.round(exp * (0.5 + Math.random() * 0.5));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(toError(signal.reason));
      return;
    }

    const onAbort = (): void => {
      clearTimeout(timer);
      reject(toError(signal?.reason));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(typeof value === "string" ? value : "Unknown error");
}

function isSafeParseResult<T>(value: unknown): value is SafeParseResult<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "success" in value &&
    typeof (value as { success: unknown }).success === "boolean"
  );
}

function runValidator<T>(validator: Validator<T>, input: unknown): T {
  if (typeof validator === "function") {
    const result = validator(input);
    if (isSafeParseResult<T>(result)) {
      if (!result.success) {
        throw result.error ?? new Error("Validation returned success: false");
      }
      return result.data;
    }
    return result;
  }

  if ("safeParse" in validator && typeof validator.safeParse === "function") {
    const result = validator.safeParse(input);
    if (!result.success) {
      throw result.error ?? new Error("Validation returned success: false");
    }
    return result.data;
  }

  if ("parse" in validator && typeof validator.parse === "function") {
    return validator.parse(input);
  }

  throw new TypeError("Invalid validator provided");
}

async function callWithTimeout<TInput>(
  provider: ModelProvider<TInput>,
  input: TInput,
  attempt: number,
  timeoutMs: number | undefined,
  externalSignal?: AbortSignal,
): Promise<string> {
  if (externalSignal?.aborted) {
    throw toError(externalSignal.reason);
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason);
  };
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  const abortPromise = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      "abort",
      () => {
        reject(toError(controller.signal.reason));
      },
      { once: true },
    );
  });

  if (timeoutMs !== undefined && timeoutMs > 0) {
    timer = setTimeout(() => {
      controller.abort(new GuardTimeoutError(provider.name, timeoutMs));
    }, timeoutMs);
  }

  try {
    return await Promise.race([
      provider.call(input, {
        signal: controller.signal,
        attempt,
        modelName: provider.name,
      }),
      abortPromise,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * Creates a resilient LLM guard function with multi-model fallback, per-provider
 * timeouts, retries with exponential backoff, JSON extraction, and schema validation.
 */
export function createResilientGuard<TInput, TOutput>(
  options: GuardOptions<TInput, TOutput>,
): (input: TInput, callOptions?: GuardCallOptions) => Promise<GuardResult<TOutput>> {
  if (options.providers.length === 0) {
    throw new Error("createResilientGuard requires at least one provider");
  }

  const retryConfig = normalizeRetry(options.retries);
  const shouldExtractJson = options.extractJson ?? true;
  const hasFallback = "fallbackValue" in options && options.fallbackValue !== undefined;

  return async (input: TInput, callOptions?: GuardCallOptions): Promise<GuardResult<TOutput>> => {
    const startTime = Date.now();
    const errors: Error[] = [];
    let totalAttempts = 0;

    for (let providerIndex = 0; providerIndex < options.providers.length; providerIndex++) {
      const provider = options.providers[providerIndex];
      if (!provider) continue;

      const timeoutMs = provider.timeoutMs ?? options.timeoutMs;
      const maxAttempts = 1 + retryConfig.maxRetries;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        totalAttempts++;
        const attemptStart = Date.now();

        try {
          const rawOutput = await callWithTimeout(
            provider,
            input,
            attempt,
            timeoutMs,
            callOptions?.signal,
          );

          let data: TOutput;
          try {
            const payload = shouldExtractJson ? extractJson(rawOutput) : rawOutput;
            data = runValidator(options.validator, payload);
          } catch (validationErr) {
            throw new GuardValidationError(provider.name, rawOutput, validationErr);
          }

          options.onAttempt?.({
            modelName: provider.name,
            providerIndex,
            attempt,
            status: "success",
            durationMs: Date.now() - attemptStart,
          });

          return {
            data,
            modelName: provider.name,
            attempts: totalAttempts,
            fallbackUsed: false,
            durationMs: Date.now() - startTime,
            rawOutput,
          };
        } catch (err) {
          const error = toError(err);
          errors.push(error);

          options.onAttempt?.({
            modelName: provider.name,
            providerIndex,
            attempt,
            status: "failure",
            durationMs: Date.now() - attemptStart,
            error,
          });

          if (callOptions?.signal?.aborted) {
            throw error;
          }

          if (attempt < maxAttempts) {
            const delayMs = computeDelayMs(attempt, retryConfig);
            await sleep(delayMs, callOptions?.signal);
          }
        }
      }
    }

    if (hasFallback) {
      return {
        data: options.fallbackValue as TOutput,
        modelName: "fallback",
        attempts: totalAttempts,
        fallbackUsed: true,
        durationMs: Date.now() - startTime,
      };
    }

    throw new GuardAggregateError(errors);
  };
}
