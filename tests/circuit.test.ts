import { CircuitBreaker } from '../src/circuit.js';
import { CircuitOpenError } from '../src/index.js';

const setup = (threshold = 3) => {
  let now = 1000;
  const changes: string[] = [];
  const breaker = new CircuitBreaker(
    { failureThreshold: threshold, resetTimeout: 500 },
    (host, state) => changes.push(`${host}:${state}`),
    () => now,
  );
  return { breaker, changes, advance: (ms: number) => (now += ms) };
};

describe('CircuitBreaker', () => {
  it('opens after consecutive failures', () => {
    const { breaker, changes } = setup();
    breaker.failure('a');
    breaker.failure('a');
    expect(breaker.state('a')).toBe('closed');
    breaker.failure('a');
    expect(breaker.state('a')).toBe('open');
    expect(changes).toEqual(['a:open']);
    expect(() => breaker.before('a')).toThrow(CircuitOpenError);
  });

  it('resets the count on success', () => {
    const { breaker } = setup();
    breaker.failure('a');
    breaker.failure('a');
    breaker.success('a');
    breaker.failure('a');
    breaker.failure('a');
    expect(breaker.state('a')).toBe('closed');
  });

  it('reports when it will retry', () => {
    const { breaker } = setup(1);
    breaker.failure('a');
    try {
      breaker.before('a');
    } catch (err) {
      expect(err).toMatchObject({ host: 'a', retryAt: 1500 });
    }
    expect.assertions(1);
  });

  it('lets one probe through after the reset timeout', () => {
    const { breaker, advance, changes } = setup(1);
    breaker.failure('a');
    advance(500);
    expect(() => breaker.before('a')).not.toThrow();
    expect(breaker.state('a')).toBe('half-open');
    expect(() => breaker.before('a')).toThrow(CircuitOpenError);
    breaker.success('a');
    expect(breaker.state('a')).toBe('closed');
    expect(changes).toEqual(['a:open', 'a:half-open', 'a:closed']);
  });

  it('reopens when the probe fails', () => {
    const { breaker, advance } = setup(5);
    for (let i = 0; i < 5; i++) breaker.failure('a');
    advance(500);
    breaker.before('a');
    breaker.failure('a');
    expect(breaker.state('a')).toBe('open');
    expect(() => breaker.before('a')).toThrow(CircuitOpenError);
  });

  it('frees the probe slot on release', () => {
    const { breaker, advance } = setup(1);
    breaker.failure('a');
    advance(500);
    breaker.before('a');
    breaker.release('a');
    expect(() => breaker.before('a')).not.toThrow();
  });

  it('keeps hosts separate and can be reset', () => {
    const { breaker } = setup(1);
    breaker.failure('a');
    expect(breaker.state('b')).toBe('closed');
    expect(() => breaker.before('b')).not.toThrow();
    breaker.reset('a');
    expect(breaker.state('a')).toBe('closed');
    breaker.failure('a');
    breaker.failure('b');
    breaker.reset();
    expect([breaker.state('a'), breaker.state('b')]).toEqual(['closed', 'closed']);
  });

  it('ignores success and release for unknown hosts', () => {
    const { breaker } = setup();
    expect(() => {
      breaker.success('x');
      breaker.release('x');
    }).not.toThrow();
  });
});
