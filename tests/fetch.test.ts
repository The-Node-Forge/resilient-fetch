import { CircuitOpenError, createFetch, resilientFetch } from '../src/index.js';
import { fast, scripted } from './helpers.js';

const URL_A = 'https://a.example/items';

describe('retries', () => {
  it('returns the first success without retrying', async () => {
    const s = scripted(200);
    const res = await createFetch({ fetch: s.fetch })(URL_A);
    expect(res.status).toBe(200);
    expect(s.calls).toHaveLength(1);
  });

  it('retries retryable statuses until success', async () => {
    const s = scripted(503, 502, 200);
    const onRetry = jest.fn();
    const res = await createFetch({ fetch: s.fetch, retry: fast, onRetry })(URL_A);
    expect(res.status).toBe(200);
    expect(s.calls).toHaveLength(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry.mock.calls[0][0]).toMatchObject({
      attempt: 1,
      delay: expect.any(Number),
    });
    expect(onRetry.mock.calls[0][0].response.status).toBe(503);
  });

  it('returns the last response once retries run out', async () => {
    const s = scripted(503);
    const res = await createFetch({ fetch: s.fetch, retry: fast })(URL_A);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('503');
    expect(s.calls).toHaveLength(3);
  });

  it.each([400, 401, 403, 404, 409, 422, 501])(
    'does not retry %i',
    async (status) => {
      const s = scripted(status, 200);
      const res = await createFetch({ fetch: s.fetch, retry: fast })(URL_A);
      expect(res.status).toBe(status);
      expect(s.calls).toHaveLength(1);
    },
  );

  it.each([408, 425, 429, 500, 502, 503, 504])(
    'retries %i by default',
    async (status) => {
      const s = scripted(status, 200);
      expect(
        (await createFetch({ fetch: s.fetch, retry: fast })(URL_A)).status,
      ).toBe(200);
    },
  );

  it('retries network errors and rethrows the last one', async () => {
    const ok = scripted(new TypeError('fetch failed'), 200);
    expect((await createFetch({ fetch: ok.fetch, retry: fast })(URL_A)).status).toBe(
      200,
    );

    const down = scripted(new TypeError('fetch failed'));
    await expect(
      createFetch({ fetch: down.fetch, retry: fast })(URL_A),
    ).rejects.toThrow('fetch failed');
    expect(down.calls).toHaveLength(3);
  });

  it('does not retry other errors', async () => {
    const s = scripted(new RangeError('bug'), 200);
    await expect(
      createFetch({ fetch: s.fetch, retry: fast })(URL_A),
    ).rejects.toThrow(RangeError);
    expect(s.calls).toHaveLength(1);
  });

  it('respects the retry count', async () => {
    const s = scripted(503);
    await createFetch({ fetch: s.fetch, retry: { ...fast, retries: 5 } })(URL_A);
    expect(s.calls).toHaveLength(6);
  });

  it('can be turned off per instance or per call', async () => {
    const a = scripted(503, 200);
    expect((await createFetch({ fetch: a.fetch, retry: false })(URL_A)).status).toBe(
      503,
    );
    const b = scripted(503, 200);
    expect(
      (await createFetch({ fetch: b.fetch, retry: fast })(URL_A, { retry: false }))
        .status,
    ).toBe(503);
  });

  it('merges per-call retry options over instance ones', async () => {
    const s = scripted(503);
    await createFetch({ fetch: s.fetch, retry: { ...fast, retries: 5 } })(URL_A, {
      retry: { retries: 1 },
    });
    expect(s.calls).toHaveLength(2);
  });

  it('accepts custom status codes', async () => {
    const s = scripted(404, 200);
    const res = await createFetch({
      fetch: s.fetch,
      retry: { ...fast, statusCodes: [404] },
    })(URL_A);
    expect(res.status).toBe(200);
  });

  it('asks shouldRetry, including async', async () => {
    const s = scripted(503, 200);
    const no = createFetch({
      fetch: s.fetch,
      retry: { ...fast, shouldRetry: async () => false },
    });
    expect((await no(URL_A)).status).toBe(503);
    const t = scripted(503, 200);
    const shouldRetry = jest.fn(({ attempt }) => attempt === 1);
    const yes = createFetch({ fetch: t.fetch, retry: { ...fast, shouldRetry } });
    expect((await yes(URL_A)).status).toBe(200);
    expect(shouldRetry).toHaveBeenCalledWith(
      expect.objectContaining({ attempt: 1 }),
    );
  });

  it('uses a custom delay', async () => {
    const s = scripted(503, 200);
    const onRetry = jest.fn();
    await createFetch({ fetch: s.fetch, retry: { delay: () => 3 }, onRetry })(URL_A);
    expect(onRetry.mock.calls[0][0].delay).toBe(3);
  });

  it('cancels the body of a response it retries', async () => {
    const cancel = jest.fn();
    const body = new ReadableStream({ cancel });
    const s = scripted(() => new Response(body, { status: 503 }), 200);
    await createFetch({ fetch: s.fetch, retry: fast })(URL_A);
    expect(cancel).toHaveBeenCalled();
  });
});

describe('Retry-After', () => {
  const withRetryAfter = (value: string) => () =>
    new Response('', { status: 503, headers: { 'retry-after': value } });

  it('waits the given time instead of backing off', async () => {
    const s = scripted(withRetryAfter('0'), 200);
    const onRetry = jest.fn();
    const res = await createFetch({
      fetch: s.fetch,
      retry: { baseDelay: 5000 },
      onRetry,
    })(URL_A);
    expect(res.status).toBe(200);
    expect(onRetry.mock.calls[0][0].delay).toBe(0);
  });

  it('gives up instead of waiting too long', async () => {
    const s = scripted(withRetryAfter('120'), 200);
    const res = await createFetch({ fetch: s.fetch, retry: fast })(URL_A);
    expect(res.status).toBe(503);
    expect(s.calls).toHaveLength(1);
  });

  it('honours a custom cap', async () => {
    const s = scripted(withRetryAfter('120'), 200);
    const onRetry = jest.fn();
    const f = createFetch({
      fetch: s.fetch,
      retry: { maxRetryAfter: 200_000 },
      onRetry,
    });
    jest.useFakeTimers();
    const pending = f(URL_A);
    await jest.advanceTimersByTimeAsync(120_000);
    jest.useRealTimers();
    expect((await pending).status).toBe(200);
    expect(onRetry.mock.calls[0][0].delay).toBe(120_000);
  });

  it('stops early when the delay would pass the total timeout', async () => {
    const s = scripted(withRetryAfter('5'), 200);
    const res = await createFetch({ fetch: s.fetch, totalTimeout: 1000 })(URL_A);
    expect(res.status).toBe(503);
    expect(s.calls).toHaveLength(1);
  });

  it('rethrows the error when the delay would pass the total timeout', async () => {
    const s = scripted(new TypeError('down'), 200);
    const f = createFetch({
      fetch: s.fetch,
      totalTimeout: 1000,
      retry: { delay: () => 5000 },
    });
    await expect(f(URL_A)).rejects.toThrow('down');
  });
});

describe('methods and bodies', () => {
  it('does not retry POST or PATCH by default', async () => {
    for (const method of ['POST', 'PATCH']) {
      const s = scripted(503, 200);
      const res = await createFetch({ fetch: s.fetch, retry: fast })(URL_A, {
        method,
        body: 'x',
      });
      expect(res.status).toBe(503);
    }
  });

  it('retries POST with an Idempotency-Key and resends the body', async () => {
    const s = scripted(503, 200);
    const res = await createFetch({ fetch: s.fetch, retry: fast })(URL_A, {
      method: 'POST',
      body: JSON.stringify({ a: 1 }),
      headers: { 'Idempotency-Key': 'k1', 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(s.bodies).toEqual(['{"a":1}', '{"a":1}']);
    expect(s.calls[1]?.headers.get('idempotency-key')).toBe('k1');
  });

  it('retries any method listed in methods', async () => {
    const s = scripted(503, 200);
    const f = createFetch({ fetch: s.fetch, retry: { ...fast, methods: ['post'] } });
    expect((await f(URL_A, { method: 'POST', body: 'x' })).status).toBe(200);
  });

  it('does not retry GET when methods excludes it', async () => {
    const s = scripted(503, 200);
    const f = createFetch({ fetch: s.fetch, retry: { ...fast, methods: ['PUT'] } });
    expect((await f(URL_A)).status).toBe(503);
  });

  it.each([
    ['string', () => 'plain', 'plain'],
    ['URLSearchParams', () => new URLSearchParams({ a: '1', b: '2' }), 'a=1&b=2'],
    ['Blob', () => new Blob(['blob-data']), 'blob-data'],
    ['ArrayBuffer', () => new TextEncoder().encode('bytes').buffer, 'bytes'],
  ])('resends a %s body on retry', async (_name, make, expected) => {
    const s = scripted(503, 200);
    await createFetch({ fetch: s.fetch, retry: fast })(URL_A, {
      method: 'PUT',
      body: make() as BodyInit,
    });
    expect(s.bodies).toEqual([expected, expected]);
  });

  it('resends a FormData body on retry', async () => {
    const s = scripted(503, 200);
    const form = new FormData();
    form.append('field', 'value');
    await createFetch({ fetch: s.fetch, retry: fast })(URL_A, {
      method: 'PUT',
      body: form,
    });
    expect(s.bodies).toHaveLength(2);
    expect(s.bodies[0]).toContain('value');
    expect(s.bodies[1]).toBe(s.bodies[0]);
  });

  it('never retries a stream body', async () => {
    const s = scripted(503, 200);
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('x'));
        c.close();
      },
    });
    const res = await createFetch({
      fetch: s.fetch,
      retry: { ...fast, methods: ['PUT'] },
    })(URL_A, {
      method: 'PUT',
      body,
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(503);
    expect(s.calls).toHaveLength(1);
  });

  it('accepts URL and Request inputs and keeps headers', async () => {
    const s = scripted(503, 200);
    const f = createFetch({ fetch: s.fetch, retry: fast });
    await f(new URL(URL_A), { headers: { 'x-a': '1' } });
    expect(s.calls[1]?.headers.get('x-a')).toBe('1');
    const t = scripted(503, 200);
    await createFetch({ fetch: t.fetch, retry: fast })(
      new Request(URL_A, {
        method: 'PUT',
        body: 'payload',
        headers: { 'x-b': '2' },
      }),
    );
    expect(t.bodies).toEqual(['payload', 'payload']);
    expect(t.calls[1]?.headers.get('x-b')).toBe('2');
    expect(t.calls[1]?.method).toBe('PUT');
  });
});

describe('circuit breaker', () => {
  const opts = {
    circuitBreaker: { failureThreshold: 2, resetTimeout: 60_000 },
    retry: false as const,
  };

  it('opens after repeated failures and fails fast', async () => {
    const s = scripted(500);
    const changes: string[] = [];
    const f = createFetch({
      fetch: s.fetch,
      ...opts,
      onCircuitChange: (h, st) => changes.push(`${h}:${st}`),
    });
    await f(URL_A);
    await f(URL_A);
    await expect(f(URL_A)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(s.calls).toHaveLength(2);
    expect(f.circuitState('a.example')).toBe('open');
    expect(changes).toEqual(['a.example:open']);
  });

  it('counts network errors and 408 but not 429 or 4xx', async () => {
    const f1 = createFetch({
      fetch: scripted(new TypeError('x'), 408).fetch,
      ...opts,
    });
    await f1(URL_A).catch(() => undefined);
    await f1(URL_A);
    expect(f1.circuitState('a.example')).toBe('open');

    const f2 = createFetch({ fetch: scripted(429, 429, 404, 404).fetch, ...opts });
    for (let i = 0; i < 4; i++) await f2(URL_A);
    expect(f2.circuitState('a.example')).toBe('closed');
  });

  it('keeps hosts separate', async () => {
    const s = scripted(500, 500, 200);
    const f = createFetch({ fetch: s.fetch, ...opts });
    await f(URL_A);
    await f(URL_A);
    expect((await f('https://b.example/x')).status).toBe(200);
  });

  it('can be reset', async () => {
    const s = scripted(500, 500, 200);
    const f = createFetch({ fetch: s.fetch, ...opts });
    await f(URL_A);
    await f(URL_A);
    f.resetCircuit('a.example');
    expect((await f(URL_A)).status).toBe(200);
  });

  it('stops retrying once the circuit opens', async () => {
    const s = scripted(503);
    const f = createFetch({
      fetch: s.fetch,
      circuitBreaker: { failureThreshold: 2 },
      retry: { ...fast, retries: 5 },
    });
    const res = await f(URL_A);
    expect(res.status).toBe(503);
    expect(s.calls).toHaveLength(2);
  });

  it('reports closed when there is no breaker', () => {
    const f = createFetch({ fetch: scripted(200).fetch });
    expect(f.circuitState('a.example')).toBe('closed');
    expect(() => f.resetCircuit()).not.toThrow();
  });
});

describe('default instance', () => {
  it('uses globalThis.fetch at call time', async () => {
    const spy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('hi'));
    expect(await (await resilientFetch(URL_A)).text()).toBe('hi');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
