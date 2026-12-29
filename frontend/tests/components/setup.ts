import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/svelte';
import { afterAll, afterEach, beforeEach, expect, vi } from 'vitest';

import { contractView, OTHER_NAMES, reads, recordSent, replySchema } from '../runtime-contract';

// Every runtime reply a test gives a component is checked against the vendored
// contract as it is read, and every body a component sends it, so a renamed
// field fails the tests that use it.
vi.mock('../../src/lib/api', async (importOriginal) => {
  const api = await importOriginal<typeof import('../../src/lib/api')>();
  const view = (method: string, path: string, body: unknown, kind: 'ok' | 'error') => {
    if (!path.startsWith('/v0/')) return body;
    const reply = replySchema(method, path, kind);
    if (reply) return contractView(body, reply[0], reply[1], reads);
    reads.unknown.add(`${method} ${path}`);
    return body;
  };
  return {
    ...api,
    fetchJson: async (path: string, options: RequestInit = {}) => {
      const method = options.method ?? 'GET';
      if (path.startsWith('/v0/') && typeof options.body === 'string') {
        recordSent(method, path, JSON.parse(options.body), reads);
      }
      try {
        return view(method, path, await api.fetchJson(path, options), 'ok');
      } catch (err) {
        if (err instanceof api.ApiResponseError) {
          err.payload = view(method, path, err.payload, 'error');
        }
        throw err;
      }
    },
  };
});

// A read that comes after its test has ended is reported by the next one, or by
// afterAll. One that comes later than that is missed.
function expectOnlyContractFields(): void {
  const unknown = [...reads.unknown].filter((field) => !OTHER_NAMES.has(field));
  reads.unknown.clear();
  expect(unknown, 'used with the runtime, and not in its contract').toEqual([]);
}

class FakeEventSource {
  url: string;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
  }

  close(): void {}

  addEventListener(_type: string, _listener: EventListenerOrEventListenerObject): void {}

  removeEventListener(_type: string, _listener: EventListenerOrEventListenerObject): void {}

  dispatchEvent(_event: Event): boolean {
    return true;
  }
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource as unknown as typeof EventSource);
  // No test reaches the network: a component that fetches gets this unless
  // the test stubs fetch itself (Compose resolves pins on mount, #784).
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`fetch is not stubbed in this test: ${String(input)}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expectOnlyContractFields();
});

afterAll(expectOnlyContractFields);
