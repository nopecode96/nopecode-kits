export interface SafeParseSuccess<T> {
  success: true;
  data: T;
}

export interface SafeParseFailure {
  success: false;
  error?: unknown;
}

export type SafeParseResult<T> = SafeParseSuccess<T> | SafeParseFailure;

export type Validator<T> =
  | ((input: unknown) => T | SafeParseResult<T>)
  | { safeParse: (input: unknown) => SafeParseResult<T> }
  | { parse: (input: unknown) => T };

export interface ProviderCallContext {
  signal: AbortSignal;
  attempt: number;
  modelName: string;
}

export interface ModelProvider<TInput> {
  name: string;
  timeoutMs?: number;
  call: (input: TInput, context: ProviderCallContext) => Promise<string>;
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitter?: boolean;
}

export type AttemptStatus = "success" | "failure";

export interface AttemptEvent {
  modelName: string;
  providerIndex: number;
  attempt: number;
  status: AttemptStatus;
  durationMs: number;
  error?: Error;
}

export interface GuardOptions<TInput, TOutput> {
  providers: ReadonlyArray<ModelProvider<TInput>>;
  validator: Validator<TOutput>;
  timeoutMs?: number;
  retries?: number | RetryOptions;
  extractJson?: boolean;
  fallbackValue?: TOutput;
  onAttempt?: (event: AttemptEvent) => void;
}

export interface GuardCallOptions {
  signal?: AbortSignal;
}

export interface GuardResult<TOutput> {
  data: TOutput;
  modelName: string;
  attempts: number;
  fallbackUsed: boolean;
  durationMs: number;
  rawOutput?: string;
}
