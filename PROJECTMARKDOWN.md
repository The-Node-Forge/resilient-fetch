<div align="center">

# resilient-fetch

[![npm](https://img.shields.io/npm/v/@the-node-forge/resilient-fetch.svg)](https://www.npmjs.com/package/@the-node-forge/resilient-fetch)
[![CI](https://github.com/The-Node-Forge/resilient-fetch/actions/workflows/ci.yaml/badge.svg)](https://github.com/The-Node-Forge/resilient-fetch/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

[Documentation](https://the-node-forge.github.io/resilient-fetch/)

</div>

A drop-in `fetch` that retries the requests that are safe to retry, backs off
politely, honours `Retry-After`, times out, and stops hammering hosts that are down.

- **Zero dependencies**, ESM and CommonJS, full TypeScript types
- Same signature as `fetch`: non-2xx responses are returned, not thrown
- Retries network errors, timeouts and 408 / 425 / 429 / 500 / 502 / 503 / 504
- Exponential backoff with full jitter, and `Retry-After` (seconds or HTTP date)
- Only retries idempotent methods, plus `POST` / `PATCH` with an `Idempotency-Key`
- Per-attempt and total timeouts that work with your own `AbortSignal`
- Optional per-host circuit breaker

## Installation

```sh
npm install @the-node-forge/resilient-fetch
```

Requires Node.js 22 or later. Also works anywhere with a standard `fetch`, `Request`
and `AbortSignal.any`.

## Usage

```ts
import { resilientFetch } from '@the-node-forge/resilient-fetch';

const res = await resilientFetch('https://api.example.com/items');
```

`resilientFetch` uses the defaults below. For your own settings, create an instance:

```ts
import { createFetch } from '@the-node-forge/resilient-fetch';

const fetch = createFetch({
  retry: { retries: 3 },
  timeout: 5_000,
  totalTimeout: 20_000,
  circuitBreaker: { failureThreshold: 5, resetTimeout: 30_000 },
  onRetry: ({ attempt, delay, response, error }) =>
    console.warn(`retry #${attempt} in ${delay}ms`, response?.status ?? error),
});

const res = await fetch('https://api.example.com/items', {
  headers: { accept: 'application/json' },
});
```

Any option can also be set for a single call:

```ts
await fetch(url, { retry: false, timeout: 60_000 });
```

## Options

| Option            | Default            | Description                                                                   |
| ----------------- | ------------------ | ----------------------------------------------------------------------------- |
| `retry`           | see below          | Retry settings, or `false` to turn retries off.                               |
| `timeout`         | `10000`            | Per-attempt timeout in ms (until response headers arrive), or `false`.        |
| `totalTimeout`    | off                | Timeout for the whole call, including retries and waits.                      |
| `circuitBreaker`  | off                | `{ failureThreshold, resetTimeout }` to turn on the per-host breaker.         |
| `fetch`           | `globalThis.fetch` | The underlying fetch, e.g. undici's or a mock.                                |
| `onRetry`         |                    | Called before each retry with `{ attempt, delay, response, error, request }`. |
| `onCircuitChange` |                    | Called with `(host, state)` when a circuit opens, half-opens or closes.       |

### `retry`

| Option          | Default                                       | Description                                                            |
| --------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| `retries`       | `2`                                           | Retries after the first attempt.                                       |
| `statusCodes`   | `[408, 425, 429, 500, 502, 503, 504]`         | Statuses to retry.                                                     |
| `methods`       | `['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']` | Methods to retry.                                                      |
| `baseDelay`     | `300`                                         | First backoff delay in ms.                                             |
| `maxDelay`      | `10000`                                       | Largest backoff delay in ms.                                           |
| `maxRetryAfter` | `60000`                                       | Longest `Retry-After` to wait; longer ones return the response.        |
| `shouldRetry`   |                                               | `(ctx) => boolean \| Promise<boolean>`, checked after the rules above. |
| `delay`         |                                               | `(ctx) => ms` to replace the backoff. `Retry-After` still wins.        |

## How it decides to retry

A failed attempt is retried only when **all** of these hold:

1. There are retries left, and the circuit for the host isn't open.
2. The method is in `methods`, or it's `POST` / `PATCH` with an `Idempotency-Key`
   header.
3. The body can be sent again. Strings, JSON, `FormData`, `Blob` and
   `URLSearchParams` can; a `ReadableStream` body is never retried.
4. It failed with a network error or per-attempt timeout, or returned a status in
   `statusCodes`.
5. `shouldRetry`, if given, agrees.

The wait is the server's `Retry-After` when present, otherwise exponential backoff
with full jitter: a random delay between 0 and
`min(maxDelay, baseDelay * 2^(attempt - 1))`. If the wait would run past
`totalTimeout`, the last response is returned (or the last error thrown) instead of
waiting.

Bodies of responses that are retried are cancelled, so connections are freed.

## Timeouts and aborting

```ts
import { FetchTimeoutError } from '@the-node-forge/resilient-fetch';

try {
  await fetch(url, { signal: controller.signal });
} catch (err) {
  if (err instanceof FetchTimeoutError) console.log(err.scope); // 'attempt' or 'total'
}
```

- `timeout` covers each attempt until the response headers arrive, so large downloads
  aren't cut off. A timed-out attempt is retried like a network error.
- `totalTimeout` covers everything, including backoff waits, and is never retried.
- Aborting your own `signal` stops immediately, even during a backoff wait, and
  rejects with your abort reason. It is never retried.

## Circuit breaker

```ts
import { CircuitOpenError } from '@the-node-forge/resilient-fetch';

const fetch = createFetch({
  circuitBreaker: { failureThreshold: 5, resetTimeout: 30_000 },
});

try {
  await fetch('https://flaky.example/data');
} catch (err) {
  if (err instanceof CircuitOpenError)
    console.log(`skip until ${new Date(err.retryAt)}`);
}

fetch.circuitState('flaky.example'); // 'closed' | 'open' | 'half-open'
fetch.resetCircuit('flaky.example');
```

- Circuits are kept per host (`host:port`) within one `createFetch` instance.
- Network errors, timeouts, 5xx and 408 count as failures. 429 and other 4xx don't,
  since the host is up.
- After `failureThreshold` failures in a row the circuit opens and calls fail at once
  with `CircuitOpenError`, without a request.
- After `resetTimeout` one probe request is let through. Success closes the circuit;
  failure opens it again.

## License

MIT
