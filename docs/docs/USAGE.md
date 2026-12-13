---
title: Usage
description: Examples.
sidebar_position: 3
---

### Defaults

```ts
import { resilientFetch } from '@the-node-forge/resilient-fetch';

const res = await resilientFetch('https://api.example.com/items');
```

### Custom instance

```ts
import { createFetch } from '@the-node-forge/resilient-fetch';

const fetch = createFetch({
  retry: { retries: 3, baseDelay: 200 },
  timeout: 5_000,
  totalTimeout: 20_000,
  circuitBreaker: { failureThreshold: 5, resetTimeout: 30_000 },
});
```

### Per call

```ts
await fetch(url, { retry: false, timeout: 60_000 });
```

### Safe POST retries

```ts
await fetch('https://api.example.com/orders', {
  method: 'POST',
  headers: { 'Idempotency-Key': crypto.randomUUID() },
  body: JSON.stringify(order),
});
```
