---
title: API Reference
description: Functions, options and errors.
sidebar_position: 4
---

### `createFetch(options?)`

Returns a `fetch`-compatible function with `circuitState(host)` and
`resetCircuit(host?)`.

### `resilientFetch`

A ready-made instance with default settings and no circuit breaker.

### Options

| Option            | Default            | Description                                         |
| ----------------- | ------------------ | --------------------------------------------------- |
| `retry`           | see below          | Retry settings, or `false`.                         |
| `timeout`         | `10000`            | Per-attempt timeout (ms) until headers, or `false`. |
| `totalTimeout`    | off                | Timeout for the whole call (ms).                    |
| `circuitBreaker`  | off                | `{ failureThreshold: 5, resetTimeout: 30000 }`.     |
| `fetch`           | `globalThis.fetch` | Underlying fetch.                                   |
| `onRetry`         |                    | `({ attempt, delay, response, error, request })`.   |
| `onCircuitChange` |                    | `(host, state)`.                                    |

### `retry` options

`retries` (2), `statusCodes` (408, 425, 429, 500, 502, 503, 504), `methods` (GET,
HEAD, OPTIONS, PUT, DELETE), `baseDelay` (300), `maxDelay` (10000), `maxRetryAfter`
(60000), `shouldRetry(ctx)`, `delay(ctx)`.

### Errors

- `FetchTimeoutError` with `timeout` and `scope` (`'attempt'` or `'total'`)
- `CircuitOpenError` with `host` and `retryAt`

### Helpers

`backoff(attempt, base, max)` and `parseRetryAfter(value)`.
