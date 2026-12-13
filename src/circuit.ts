import { CircuitOpenError } from './errors.js';
import type { CircuitBreakerOptions, CircuitState } from './types.js';

interface Circuit {
  state: CircuitState;
  failures: number;
  openedAt: number;
  probing: boolean;
}

export class CircuitBreaker {
  private readonly circuits = new Map<string, Circuit>();
  private readonly threshold: number;
  private readonly resetTimeout: number;

  constructor(
    options: CircuitBreakerOptions,
    private readonly onChange?: (host: string, state: CircuitState) => void,
    private readonly now: () => number = Date.now,
  ) {
    this.threshold = options.failureThreshold ?? 5;
    this.resetTimeout = options.resetTimeout ?? 30_000;
  }

  state(host: string): CircuitState {
    return this.circuits.get(host)?.state ?? 'closed';
  }

  private set(host: string, circuit: Circuit, state: CircuitState) {
    if (circuit.state === state) return;
    circuit.state = state;
    this.onChange?.(host, state);
  }

  /** Throws if requests to `host` should fail fast; otherwise lets one through. */
  before(host: string) {
    const circuit = this.circuits.get(host);
    if (!circuit || circuit.state === 'closed') return;
    if (circuit.state === 'open') {
      const retryAt = circuit.openedAt + this.resetTimeout;
      if (this.now() < retryAt) throw new CircuitOpenError(host, retryAt);
      this.set(host, circuit, 'half-open');
    }
    // half-open: one probe at a time
    if (circuit.probing) throw new CircuitOpenError(host, this.now());
    circuit.probing = true;
  }

  success(host: string) {
    const circuit = this.circuits.get(host);
    if (!circuit) return;
    circuit.failures = 0;
    circuit.probing = false;
    this.set(host, circuit, 'closed');
  }

  failure(host: string) {
    let circuit = this.circuits.get(host);
    if (!circuit) {
      circuit = { state: 'closed', failures: 0, openedAt: 0, probing: false };
      this.circuits.set(host, circuit);
    }
    circuit.failures += 1;
    if (circuit.state === 'half-open' || circuit.failures >= this.threshold) {
      circuit.openedAt = this.now();
      circuit.probing = false;
      this.set(host, circuit, 'open');
    }
  }

  /** Releases a half-open probe that ended without a verdict, e.g. the caller aborted. */
  release(host: string) {
    const circuit = this.circuits.get(host);
    if (circuit) circuit.probing = false;
  }

  reset(host?: string) {
    if (host === undefined) this.circuits.clear();
    else this.circuits.delete(host);
  }
}
