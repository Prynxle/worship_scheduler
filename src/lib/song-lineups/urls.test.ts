import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isPublicAddress, parseHttpUrl, verifyReachableHttpUrl } from './urls';

const { lookupMock, httpRequestMock, httpsRequestMock } = vi.hoisted(() => ({
  lookupMock: vi.fn(),
  httpRequestMock: vi.fn(),
  httpsRequestMock: vi.fn(),
}));

vi.mock('node:dns/promises', () => ({ lookup: lookupMock }));
vi.mock('node:http', () => ({ default: { request: httpRequestMock } }));
vi.mock('node:https', () => ({ default: { request: httpsRequestMock } }));

type PinnedAddress = { address: string; family: number };
type LookupCallback = (error: Error | null, value: string | PinnedAddress[], family?: number) => void;
type RequestLookup = (hostname: string, options: { all?: boolean }, callback: LookupCallback) => void;
type RequestOptions = { lookup?: RequestLookup };
type RequestStub = { status?: number; location?: string; all?: boolean; timeout?: boolean };

let lastLookupValue: string | PinnedAddress[] | undefined;

/** Mimic the two lookup callback shapes Node can request from `https.request`. */
function stubTransport(requestMock: ReturnType<typeof vi.fn>, { status = 200, location, all = false, timeout = false }: RequestStub = {}) {
  requestMock.mockImplementation((_url: URL, options: RequestOptions, onResponse: (response: { statusCode: number; headers: Record<string, string>; destroy: () => void }) => void) => {
    const handlers = new Map<string, (error?: Error) => void>();
    const request = {
      on: vi.fn((event: string, handler: (error?: Error) => void) => {
        handlers.set(event, handler);
        return request;
      }),
      end: vi.fn(() => {
        if (timeout) {
          handlers.get('timeout')?.();
          return request;
        }
        options.lookup?.('example.com', all ? { all: true } : {}, (error, value) => {
          if (error) {
            handlers.get('error')?.(error);
            return;
          }
          lastLookupValue = value;
          // Reproduce Node's rejection of the wrong callback shape before a
          // socket opens; the old scalar-only implementation should fail here.
          if (all !== Array.isArray(value)) {
            handlers.get('error')?.(new Error('Invalid lookup callback shape'));
            return;
          }
          queueMicrotask(() => onResponse({
            statusCode: status,
            headers: location ? { location } : {},
            destroy: vi.fn(),
          }));
        });
        return request;
      }),
      destroy: vi.fn((error?: Error) => {
        if (error) handlers.get('error')?.(error);
        return request;
      }),
    };
    return request;
  });
}

describe('song lineup URL validation', () => {
  it('accepts only well-formed HTTP and HTTPS URLs without credentials', () => {
    expect(parseHttpUrl('https://example.com/song')).toBe('https://example.com/song');
    expect(parseHttpUrl('http://example.com')).toBe('http://example.com/');
    for (const url of ['javascript:alert(1)', 'data:text/html,hello', 'file:///etc/passwd', 'ftp://example.com/song', 'https://user:pass@example.com/song', 'not a url']) {
      expect(parseHttpUrl(url)).toBeNull();
    }
  });

  it('blocks private, loopback, link-local, reserved, and non-global addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '224.0.0.1', '::1', 'fc00::1', 'fe80::1', '2001:db8::1', '2001:0db8:0:0:0:0:0:1']) {
      expect(isPublicAddress(ip)).toBe(false);
    }
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
  });
});

describe('verifyReachableHttpUrl', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    lastLookupValue = undefined;
  });

  it('pins one address in the all-addresses callback shape requested by Node (GH #163)', async () => {
    lookupMock.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    stubTransport(httpsRequestMock, { all: true, status: 200 });

    const url = 'https://www.youtube.com/watch?v=lbSPw7f3FxI&list=RDlbSPw7f3FxI&start_radio=1';
    await expect(verifyReachableHttpUrl(url)).resolves.toBe(true);

    expect(lookupMock).toHaveBeenCalledWith('www.youtube.com', { all: true, verbatim: true });
    expect(lastLookupValue).toEqual([{ address: '93.184.216.34', family: 4 }]);
    expect(httpsRequestMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the single-address callback shape for legacy lookup callers', async () => {
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    stubTransport(httpsRequestMock, { all: false, status: 200 });

    await expect(verifyReachableHttpUrl('https://open.spotify.com/track/abc')).resolves.toBe(true);

    expect(lastLookupValue).toBe('93.184.216.34');
    expect(httpsRequestMock).toHaveBeenCalledTimes(1);
  });

  it('rejects DNS answers containing a restricted address before opening a socket', async () => {
    lookupMock.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);

    await expect(verifyReachableHttpUrl('https://example.com/song')).resolves.toBe(false);
    expect(httpsRequestMock).not.toHaveBeenCalled();
    expect(httpRequestMock).not.toHaveBeenCalled();
  });

  it('rejects non-2xx responses', async () => {
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    stubTransport(httpsRequestMock, { all: true, status: 404 });

    await expect(verifyReachableHttpUrl('https://example.com/song')).resolves.toBe(false);
  });

  it('does not follow a redirect to a restricted location', async () => {
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    stubTransport(httpsRequestMock, { all: true, status: 302, location: 'http://127.0.0.1/private' });

    await expect(verifyReachableHttpUrl('https://example.com/song')).resolves.toBe(false);
    expect(httpsRequestMock).toHaveBeenCalledTimes(1);
    expect(httpRequestMock).not.toHaveBeenCalled();
  });

  it('rejects credentials, nonstandard ports, and non-HTTP(S) URLs before DNS', async () => {
    for (const url of [
      'ftp://example.com/song',
      'https://user:pass@example.com/song',
      'https://example.com:8443/song',
    ]) {
      await expect(verifyReachableHttpUrl(url)).resolves.toBe(false);
    }
    expect(lookupMock).not.toHaveBeenCalled();
    expect(httpsRequestMock).not.toHaveBeenCalled();
    expect(httpRequestMock).not.toHaveBeenCalled();
  });

  it('fails a request that times out', async () => {
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    stubTransport(httpsRequestMock, { all: true, timeout: true });

    await expect(verifyReachableHttpUrl('https://example.com/song')).resolves.toBe(false);
  });
});
