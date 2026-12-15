import { AsyncLocalStorage } from 'node:async_hooks';

export type RoundTripRecord = {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestBytes: number;
  responseBytes: number;
  hostClass: 'auth' | 'rest' | 'other';
};

export type RoundTripStore = {
  records: RoundTripRecord[];
};

type StoreContext = {
  store: RoundTripStore;
};

const storage = new AsyncLocalStorage<StoreContext>();

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NUMERIC_SEGMENT = /^\d+$/;

export function createRoundTripStore(): RoundTripStore {
  return { records: [] };
}

export function runWithRoundTripStore<T>(store: RoundTripStore, fn: () => Promise<T> | T): Promise<T> | T {
  return storage.run({ store }, fn);
}

export function getRoundTripStore(): RoundTripStore | undefined {
  return storage.getStore()?.store;
}

export function normalizeRequestTarget(input: string | URL): string {
  const url = input instanceof URL ? input : new URL(String(input), 'https://local.invalid');
  const segments = url.pathname.split('/').filter(Boolean).map((segment) => {
    if (UUID_SEGMENT.test(segment) || NUMERIC_SEGMENT.test(segment)) return ':id';
    return segment;
  });
  return `/${segments.join('/')}`;
}

function classifyHost(url: URL): RoundTripRecord['hostClass'] {
  const path = url.pathname.toLowerCase();
  const host = url.hostname.toLowerCase();
  if (path.includes('/auth/v1') || host.includes('auth')) return 'auth';
  if (path.includes('/rest/v1') || host.includes('rest')) return 'rest';
  return 'other';
}

function normalizeMethod(method: string | undefined): string {
  return (method ?? 'GET').toUpperCase();
}

function readContentLength(headers: Headers | undefined): number {
  if (!headers) return 0;
  const value = headers.get('content-length');
  if (!value) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

async function measureRequestBytes(request: Request): Promise<number> {
  const contentLength = readContentLength(request.headers);
  if (contentLength > 0) return contentLength;
  if (!request.body) return 0;
  try {
    const clone = request.clone();
    const buffer = await clone.arrayBuffer();
    return buffer.byteLength;
  } catch {
    return 0;
  }
}

async function measureInitBodyBytes(body: BodyInit | null | undefined): Promise<number> {
  if (body == null) return 0;
  if (typeof body === 'string') return new TextEncoder().encode(body).byteLength;
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString()).byteLength;
  if (body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  // FormData/streams: avoid consuming; size unknown.
  return 0;
}

async function captureResponse(response: Response, record: RoundTripRecord): Promise<Response> {
  const contentLength = readContentLength(response.headers);
  if (contentLength > 0) {
    record.responseBytes = contentLength;
    return response;
  }
  if (!response.body) {
    record.responseBytes = 0;
    return response;
  }

  const [clientStream, measureStream] = response.body.tee();
  const measured = new Response(clientStream, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });

  void (async () => {
    try {
      const reader = measureStream.getReader();
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value?.byteLength ?? 0;
      }
      record.responseBytes = total;
    } catch {
      // Measurement failure must not affect the caller's response stream.
    }
  })();

  return measured;
}

export type CountingFetch = typeof fetch;

export function createCountingFetch(baseFetch: typeof fetch = fetch): CountingFetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const store = getRoundTripStore();
    const request = input instanceof Request ? input : new Request(input, init);
    const method = normalizeMethod(request.method || init?.method);
    const url = new URL(request.url);
    const record: RoundTripRecord = {
      method,
      path: normalizeRequestTarget(url),
      status: 0,
      durationMs: 0,
      requestBytes: 0,
      responseBytes: 0,
      hostClass: classifyHost(url),
    };

    const started = performance.now();
    try {
      record.requestBytes = input instanceof Request ? await measureRequestBytes(request) : readContentLength(new Headers(init?.headers)) || await measureInitBodyBytes(init?.body ?? null);
      const response = await baseFetch(input, init);
      record.status = response.status;
      record.durationMs = Number((performance.now() - started).toFixed(3));
      const wrapped = await captureResponse(response, record);
      if (store) store.records.push(record);
      return wrapped;
    } catch (error) {
      record.status = 0;
      record.durationMs = Number((performance.now() - started).toFixed(3));
      if (store) store.records.push(record);
      throw error;
    }
  };
}

export function summarizeRoundTrips(records: RoundTripRecord[]) {
  const byPath = new Map<string, number>();
  for (const record of records) {
    const key = `${record.method} ${record.path}`;
    byPath.set(key, (byPath.get(key) ?? 0) + 1);
  }
  return {
    total: records.length,
    byPath: Object.fromEntries([...byPath.entries()].sort(([a], [b]) => a.localeCompare(b))),
  };
}
