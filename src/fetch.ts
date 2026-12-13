import { backoff, parseRetryAfter } from './backoff.js';
import { CircuitBreaker } from './circuit.js';
import { FetchTimeoutError } from './errors.js';
import type {
  CircuitState,
  ResilientFetchOptions,
  ResilientRequestInit,
  RetryContext,
  RetryOptions,
} from './types.js';

export const DEFAULT_STATUS_CODES = [408, 425, 429, 500, 502, 503, 504];
export const DEFAULT_METHODS = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'];
const DEFAULT_TIMEOUT = 10_000;

export interface ResilientFetch {
  (input: RequestInfo | URL, init?: ResilientRequestInit): Promise<Response>;
  /** Circuit state for a host, e.g. `api.example.com`. */
  circuitState(host: string): CircuitState;
  /** Closes the circuit for one host, or all hosts. */
  resetCircuit(host?: string): void;
}

const isRetryableError = (error: unknown) =>
  // by name, since fetch can throw a TypeError from another realm (vm contexts, test runners)
  (typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'TypeError') ||
  (error instanceof FetchTimeoutError && error.scope === 'attempt');

const countsAsFailure = (status: number) => status >= 500 || status === 408;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

const timer = (ms: number | false | undefined, scope: 'attempt' | 'total') => {
  const controller = new AbortController();
  const handle =
    ms === false || ms === undefined
      ? undefined
      : setTimeout(() => controller.abort(new FetchTimeoutError(ms, scope)), ms);
  return { signal: controller.signal, clear: () => clearTimeout(handle) };
};

const isReplayable = (init: RequestInit) =>
  !(typeof ReadableStream !== 'undefined' && init.body instanceof ReadableStream);

/**
 * Creates a `fetch` with retries, timeouts and an optional per-host circuit breaker.
 *
 * @example
 * const fetch = createFetch({ retry: { retries: 3 }, timeout: 5000 });
 * const res = await fetch('https://api.example.com/items');
 */
export const createFetch = (options: ResilientFetchOptions = {}): ResilientFetch => {
  const breaker = options.circuitBreaker
    ? new CircuitBreaker(options.circuitBreaker, options.onCircuitChange)
    : undefined;

  const resilientFetch = async (
    input: RequestInfo | URL,
    init: ResilientRequestInit = {},
  ) => {
    const {
      retry: retryOverride,
      timeout: timeoutOverride,
      totalTimeout: totalOverride,
      ...requestInit
    } = init;
    const baseFetch = options.fetch ?? globalThis.fetch;
    const retryConfig = retryOverride ?? options.retry;
    const retry: RetryOptions =
      retryConfig === false ? { retries: 0 } : { ...options.retry, ...retryConfig };
    const retries = retry.retries ?? 2;
    const statusCodes = retry.statusCodes ?? DEFAULT_STATUS_CODES;
    const methods = (retry.methods ?? DEFAULT_METHODS).map((m) => m.toUpperCase());
    const attemptTimeout = timeoutOverride ?? options.timeout ?? DEFAULT_TIMEOUT;
    const totalTimeout = totalOverride ?? options.totalTimeout;

    const request = new Request(input, requestInit);
    const { host } = new URL(request.url);
    const methodAllowed =
      methods.includes(request.method) ||
      (['POST', 'PATCH'].includes(request.method) &&
        request.headers.has('idempotency-key'));
    const replayable = isReplayable(requestInit);
    const userSignal = request.signal;
    const total = timer(totalTimeout, 'total');
    const outer = AbortSignal.any([userSignal, total.signal]);
    const deadline =
      totalTimeout === undefined ? Infinity : Date.now() + totalTimeout;

    try {
      for (let attempt = 1; ; attempt++) {
        breaker?.before(host);
        const perAttempt = timer(attemptTimeout, 'attempt');
        let response: Response | undefined;
        let error: unknown;
        try {
          const attemptRequest =
            attempt === 1 && retries === 0 ? request : request.clone();
          response = await baseFetch(attemptRequest, {
            signal: AbortSignal.any([outer, perAttempt.signal]),
          });
        } catch (err) {
          error =
            perAttempt.signal.aborted && !outer.aborted
              ? perAttempt.signal.reason
              : err;
        } finally {
          perAttempt.clear();
        }

        if (outer.aborted) {
          breaker?.release(host);
          throw userSignal.aborted ? userSignal.reason : total.signal.reason;
        }

        if (breaker) {
          if (error !== undefined || countsAsFailure(response!.status))
            breaker.failure(host);
          else if (response!.status !== 429) breaker.success(host);
          else breaker.release(host);
        }

        const ctx: RetryContext = { attempt, response, error, request };
        const retryable =
          attempt <= retries &&
          replayable &&
          methodAllowed &&
          breaker?.state(host) !== 'open' &&
          (error !== undefined
            ? isRetryableError(error)
            : statusCodes.includes(response!.status)) &&
          (retry.shouldRetry ? await retry.shouldRetry(ctx) : true);
        if (!retryable) {
          if (error !== undefined) throw error;
          return response!;
        }

        const retryAfter = response
          ? parseRetryAfter(response.headers.get('retry-after'))
          : undefined;
        if (retryAfter !== undefined && retryAfter > (retry.maxRetryAfter ?? 60_000))
          return response!;
        const delay =
          retryAfter ??
          retry.delay?.(ctx) ??
          backoff(attempt, retry.baseDelay ?? 300, retry.maxDelay ?? 10_000);
        if (Date.now() + delay >= deadline) {
          if (error !== undefined) throw error;
          return response!;
        }

        await response?.body?.cancel().catch(() => undefined);
        options.onRetry?.({ ...ctx, delay });
        await sleep(delay, outer);
      }
    } finally {
      total.clear();
    }
  };

  return Object.assign(resilientFetch, {
    circuitState: (h: string): CircuitState => breaker?.state(h) ?? 'closed',
    resetCircuit: (h?: string) => breaker?.reset(h),
  });
};

/** A ready-made instance with the default settings and no circuit breaker. */
export const resilientFetch = createFetch();
