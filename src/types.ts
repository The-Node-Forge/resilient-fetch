export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface RetryContext {
  /** Attempt that just failed, starting at 1. */
  attempt: number;
  response?: Response;
  error?: unknown;
  request: Request;
}

export interface RetryOptions {
  /** Retries after the first attempt. Defaults to 2. */
  retries?: number;
  /** Status codes to retry. Defaults to 408, 425, 429, 500, 502, 503, 504. */
  statusCodes?: number[];
  /** Methods to retry. Defaults to GET, HEAD, OPTIONS, PUT, DELETE. POST and PATCH are retried when they carry an Idempotency-Key header. */
  methods?: string[];
  /** First backoff delay in ms. Defaults to 300. */
  baseDelay?: number;
  /** Largest backoff delay in ms. Defaults to 10 000. */
  maxDelay?: number;
  /** Longest Retry-After to wait in ms; longer ones return the response instead. Defaults to 60 000. */
  maxRetryAfter?: number;
  /** Custom retry decision. Runs after the built-in checks pass. */
  shouldRetry?: (ctx: RetryContext) => boolean | Promise<boolean>;
  /** Custom delay in ms. Retry-After still takes precedence. */
  delay?: (ctx: RetryContext) => number;
}

export interface CircuitBreakerOptions {
  /** Consecutive failures that open the circuit. Defaults to 5. */
  failureThreshold?: number;
  /** How long the circuit stays open in ms. Defaults to 30 000. */
  resetTimeout?: number;
}

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface ResilientFetchOptions {
  /** Underlying fetch. Defaults to `globalThis.fetch`. */
  fetch?: FetchLike;
  /** Retry settings, or `false` to turn retries off. */
  retry?: RetryOptions | false;
  /** Per-attempt timeout in ms, or `false`. Defaults to 10 000. */
  timeout?: number | false;
  /** Timeout for the whole call including retries, in ms. Off by default. */
  totalTimeout?: number;
  /** Per-host circuit breaker settings, or `false` (the default) to turn it off. */
  circuitBreaker?: CircuitBreakerOptions | false;
  /** Called before each retry. */
  onRetry?: (ctx: RetryContext & { delay: number }) => void;
  /** Called when a host's circuit changes state. */
  onCircuitChange?: (host: string, state: CircuitState) => void;
}

export interface ResilientRequestInit extends RequestInit {
  /** Per-call overrides. */
  retry?: RetryOptions | false;
  timeout?: number | false;
  totalTimeout?: number;
}
