import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createFetch, FetchTimeoutError } from '../src/index.js';

type Handler = (req: IncomingMessage, res: ServerResponse, hit: number) => void;

let base = '';
let handler: Handler = (_req, res) => res.end();
let hits = 0;
const server = createServer((req, res) => {
  hits += 1;
  handler(req, res, hits);
});

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  hits = 0;
});

const later = (ms: number, fn: () => void) => setTimeout(fn, ms).unref();

describe('against a real server', () => {
  it('retries an attempt that times out', async () => {
    handler = (_req, res, hit) =>
      hit === 1 ? later(300, () => res.end('slow')) : res.end('fast');
    const res = await createFetch({ timeout: 50, retry: { baseDelay: 1 } })(base);
    expect(await res.text()).toBe('fast');
    expect(hits).toBe(2);
  });

  it('throws FetchTimeoutError when every attempt times out', async () => {
    handler = (_req, res) => later(300, () => res.end());
    const err = await createFetch({
      timeout: 30,
      retry: { retries: 1, baseDelay: 1 },
    })(base).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FetchTimeoutError);
    expect(err).toMatchObject({ scope: 'attempt', timeout: 30 });
    expect(hits).toBe(2);
  });

  it('stops everything at the total timeout', async () => {
    handler = (_req, res) => later(300, () => res.end());
    const start = Date.now();
    const err = await createFetch({ timeout: false, totalTimeout: 80 })(base).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ name: 'FetchTimeoutError', scope: 'total' });
    expect(Date.now() - start).toBeLessThan(250);
    expect(hits).toBe(1);
  });

  it('accepts timeouts per call', async () => {
    handler = (_req, res) => later(150, () => res.end('ok'));
    const f = createFetch({ timeout: 20, retry: false });
    await expect(f(base)).rejects.toBeInstanceOf(FetchTimeoutError);
    expect(await (await f(base, { timeout: 1000 })).text()).toBe('ok');
    await expect(
      f(base, { timeout: false, totalTimeout: 20 }),
    ).rejects.toMatchObject({ scope: 'total' });
  });

  it('does not time out while the body is still streaming', async () => {
    handler = (_req, res) => {
      res.writeHead(200);
      res.write('a');
      later(150, () => res.end('b'));
    };
    const res = await createFetch({ timeout: 50 })(base);
    expect(await res.text()).toBe('ab');
  });

  it('stops at once when the caller aborts, without retrying', async () => {
    handler = (_req, res) => later(300, () => res.end());
    const controller = new AbortController();
    later(30, () => controller.abort());
    const err = await createFetch({ retry: { baseDelay: 1 } })(base, {
      signal: controller.signal,
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'AbortError' });
    expect(hits).toBe(1);
  });

  it('keeps a custom abort reason', async () => {
    handler = (_req, res) => later(300, () => res.end());
    const controller = new AbortController();
    later(20, () => controller.abort(new Error('user left')));
    await expect(createFetch()(base, { signal: controller.signal })).rejects.toThrow(
      'user left',
    );
  });

  it('stops during the backoff wait when the caller aborts', async () => {
    handler = (_req, res) => {
      res.statusCode = 503;
      res.end();
    };
    const controller = new AbortController();
    const start = Date.now();
    const pending = createFetch({
      retry: { baseDelay: 5000, maxDelay: 5000, delay: () => 5000 },
    })(base, {
      signal: controller.signal,
    });
    later(50, () => controller.abort());
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - start).toBeLessThan(1000);
    expect(hits).toBe(1);
  });

  it('does not count a caller abort against a recovering host', async () => {
    handler = (_req, res, hit) => {
      if (hit === 1) {
        res.statusCode = 500;
        res.end();
      } else if (hit === 2) later(300, () => res.end('slow'));
      else res.end('ok');
    };
    const f = createFetch({
      retry: false,
      circuitBreaker: { failureThreshold: 1, resetTimeout: 20 },
    });
    await f(base);
    expect(f.circuitState(`127.0.0.1:${new URL(base).port}`)).toBe('open');
    await new Promise((r) => setTimeout(r, 30));
    const controller = new AbortController();
    later(20, () => controller.abort());
    await expect(f(base, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(await (await f(base)).text()).toBe('ok');
  });

  it('rejects right away with an already-aborted signal', async () => {
    await expect(
      createFetch()(base, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('follows Retry-After from the server', async () => {
    handler = (_req, res, hit) => {
      if (hit === 1) {
        res.writeHead(429, { 'retry-after': '0' });
        res.end();
      } else res.end('done');
    };
    const res = await createFetch()(base);
    expect(await res.text()).toBe('done');
  });

  it('resends a POST body with an Idempotency-Key', async () => {
    const seen: string[] = [];
    handler = (req, res, hit) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push(`${req.headers['idempotency-key']}:${body}`);
        res.statusCode = hit === 1 ? 502 : 201;
        res.end();
      });
    };
    const res = await createFetch({ retry: { baseDelay: 1 } })(`${base}/orders`, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'order-9' },
      body: JSON.stringify({ sku: 'x' }),
    });
    expect(res.status).toBe(201);
    expect(seen).toEqual(['order-9:{"sku":"x"}', 'order-9:{"sku":"x"}']);
  });

  it('retries a refused connection', async () => {
    const dead = createServer();
    await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r));
    const { port } = dead.address() as AddressInfo;
    await new Promise<void>((r) => dead.close(() => r()));
    const onRetry = jest.fn();
    await expect(
      createFetch({ retry: { baseDelay: 1 }, onRetry })(`http://127.0.0.1:${port}`),
    ).rejects.toMatchObject({ name: 'TypeError' });
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
