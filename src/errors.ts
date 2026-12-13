/** Thrown when an attempt, or the whole call, runs past its timeout. */
export class FetchTimeoutError extends Error {
  readonly timeout: number;
  readonly scope: 'attempt' | 'total';

  constructor(timeout: number, scope: 'attempt' | 'total') {
    super(`request timed out after ${timeout}ms (${scope})`);
    this.name = 'FetchTimeoutError';
    this.timeout = timeout;
    this.scope = scope;
  }
}

/** Thrown without making a request while the circuit for a host is open. */
export class CircuitOpenError extends Error {
  readonly host: string;
  readonly retryAt: number;

  constructor(host: string, retryAt: number) {
    super(`circuit open for ${host} until ${new Date(retryAt).toISOString()}`);
    this.name = 'CircuitOpenError';
    this.host = host;
    this.retryAt = retryAt;
  }
}
