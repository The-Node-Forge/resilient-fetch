import type { FetchLike } from '../src/index.js';

export type Step = number | Error | (() => Response | Promise<Response>) | Response;

/** A fetch that plays back `steps` in order and records each request. */
export const scripted = (...steps: Step[]) => {
  const calls: Request[] = [];
  const bodies: string[] = [];
  const fetch: FetchLike = async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    calls.push(request);
    bodies.push(request.body ? await request.text() : '');
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step instanceof Error) throw step;
    if (typeof step === 'number')
      return new Response(String(step), { status: step });
    if (typeof step === 'function') return step();
    return step as Response;
  };
  return { fetch, calls, bodies };
};

export const fast = { baseDelay: 1, maxDelay: 2 };
