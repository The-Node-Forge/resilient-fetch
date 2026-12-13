import {
  CircuitOpenError,
  createFetch,
  FetchTimeoutError,
  resilientFetch,
  type ResilientFetchOptions,
} from '@the-node-forge/resilient-fetch';

const options: ResilientFetchOptions = {
  retry: { retries: 3, statusCodes: [503] },
  timeout: 5000,
  circuitBreaker: { failureThreshold: 5 },
  onRetry: ({ attempt, delay }) => console.log(attempt, delay),
};
const f = createFetch(options);

export const run = async () => {
  try {
    const res: Response = await f('https://example.com', {
      retry: false,
      timeout: 100,
    });
    await resilientFetch(new URL('https://example.com'));
    return f.circuitState('example.com') === 'open' ? null : res;
  } catch (err) {
    if (err instanceof FetchTimeoutError || err instanceof CircuitOpenError)
      return null;
    throw err;
  }
};
