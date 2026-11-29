import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  dayDifference,
  isWithinTemporalWindow,
  DayCacheManager,
  createDefaultDayCacheManager,
  defaultFetch,
  getPendingMauId,
  markMauReported,
} from '../../web/data-provider.js';

describe('Temporal window calculations', () => {
  it('calculates calendar day differences across month boundaries', () => {
    expect(dayDifference('2026-09-02', '2026-09-02')).toBe(0);
    expect(dayDifference('2026-09-03', '2026-09-02')).toBe(1);
    expect(dayDifference('2026-09-01', '2026-09-02')).toBe(-1);
    expect(dayDifference('2026-10-02', '2026-09-02')).toBe(30);
    expect(dayDifference('2026-10-03', '2026-09-02')).toBe(31);
    expect(dayDifference('2026-10-04', '2026-09-02')).toBe(32);
    expect(dayDifference('2026-03-01', '2026-02-28')).toBe(1);
  });

  it('enforces temporal window with configurable maxDays buffer', () => {
    const today = '2026-09-02';
    expect(isWithinTemporalWindow('2026-09-02', today, 31)).toBe(true);
    expect(isWithinTemporalWindow('2026-10-03', today, 31)).toBe(true);
    expect(isWithinTemporalWindow('2026-08-02', today, 31)).toBe(true);
    expect(isWithinTemporalWindow('2026-10-04', today, 31)).toBe(false);
    expect(isWithinTemporalWindow('2026-08-01', today, 31)).toBe(false);
  });
});

describe('DayCacheManager (ADR 0025)', () => {
  beforeEach(() => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.clear();
    } catch (e) {}
  });

  it('creates default instance via factory', () => {
    const manager = createDefaultDayCacheManager();
    expect(manager).toBeInstanceOf(DayCacheManager);
    expect(manager.apiBase).toBe('/api/v3/calendar');
  });

  it('stores and retrieves cached unified day payload', async () => {
    const manager = new DayCacheManager({ todayFn: () => '2026-09-03' });
    const dayData = {
      date: '2026-09-03',
      name: 'Gregory the Great',
      translation: 'nrsvue',
      readings: { 'Job 1:1': { citation: 'Job 1:1', verses: [], html: '<p>text</p>' } },
    };

    await manager.set('2026-09-03', dayData, 'nrsvue');
    const cached = await manager.get('2026-09-03', 'nrsvue');
    expect(cached).not.toBeNull();
    expect(cached?.name).toBe('Gregory the Great');
    expect(cached?.readings['Job 1:1']).toBeDefined();
  });

  it('automatically clears stale cache when cache epoch changes', async () => {
    const mockStorage = {
      _data: {
        'pwc-cache-epoch': 'old-epoch-2026-01-01',
        'pwc-day:nrsvue:2026-09-03': JSON.stringify({ name: 'Old Stale Day' }),
      },
      getItem(k) { return this._data[k] ?? null; },
      setItem(k, v) { this._data[k] = String(v); },
      removeItem(k) { delete this._data[k]; },
      key(i) { return Object.keys(this._data)[i] ?? null; },
      get length() { return Object.keys(this._data).length; },
    };

    const manager = new DayCacheManager({ storage: mockStorage });
    expect(mockStorage.getItem('pwc-cache-epoch')).toBe('2026-10-16-v1');
    expect(await manager.get('2026-09-03')).toBeNull();
  });

  it('purges entries older than 30 days', async () => {
    const manager = new DayCacheManager({ todayFn: () => '2026-09-03' });
    const today = '2026-09-03';

    await manager.set('2026-09-03', {
      date: '2026-09-03',
      fetchedAt: Date.now(),
      expiresAt: Date.now() + 30 * 86400000,
    });

    await manager.set('2026-07-01', {
      date: '2026-07-01',
      fetchedAt: Date.now() - 40 * 86400000,
      expiresAt: Date.now() - 10 * 86400000,
    });

    const purged = await manager.purge(today, 30);
    expect(purged).toBe(1);
    expect(await manager.get('2026-07-01')).toBeNull();
    expect(await manager.get('2026-09-03')).not.toBeNull();
  });

  it('skips purge when unrestricted mode is active', async () => {
    const manager = new DayCacheManager({ unrestricted: true });
    const today = '2026-09-03';

    await manager.set('2026-07-01', {
      date: '2026-07-01',
      fetchedAt: Date.now() - 40 * 86400000,
      expiresAt: Date.now() - 10 * 86400000,
    });

    const purged = await manager.purge(today, 30);
    expect(purged).toBe(0);
    expect(await manager.get('2026-07-01')).not.toBeNull();
  });

  it('appends unrestricted query parameter when unrestricted mode is active', async () => {
    const mockPayload = { date: '2026-07-01', name: 'Canada Day', readings: {} };
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockPayload,
    });
    const manager = new DayCacheManager({ fetchFn, unrestricted: true });
    await manager.getDay('2026-07-01');
    expect(fetchFn).toHaveBeenCalledWith('/api/v3/calendar?date=2026-07-01&translation=nrsvue&unrestricted=1');
  });

  it('throws "Network connection required" on offline cache miss', async () => {
    const manager = new DayCacheManager({
      fetchFn: vi.fn().mockRejectedValue(new Error('Failed to fetch')),
    });

    // Simulate window.__pwcOffline
    // @ts-expect-error test mock
    globalThis.__pwcOffline = true;
    try {
      await expect(manager.getDay('2026-09-03')).rejects.toThrow('Network connection required');
    } finally {
      // @ts-expect-error test mock
      delete globalThis.__pwcOffline;
    }
  });

  it('fetches from API when not cached and stores result', async () => {
    const mockPayload = {
      date: '2026-09-03',
      name: 'Gregory the Great',
      translation: 'nrsvue',
      readings: {},
    };
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockPayload,
    });

    const manager = new DayCacheManager({ fetchFn, todayFn: () => '2026-09-03' });
    const result = await manager.getDay('2026-09-03');
    expect(fetchFn).toHaveBeenCalledWith('/api/v3/calendar?date=2026-09-03&translation=nrsvue');
    expect(result.name).toBe('Gregory the Great');

    // Subsequent call should hit cache without calling fetch
    fetchFn.mockClear();
    const cachedResult = await manager.getDay('2026-09-03');
    expect(fetchFn).not.toHaveBeenCalled();
    expect(cachedResult.name).toBe('Gregory the Great');
  });

  it('prefetches batch and populates cache for all days in batch', async () => {
    const mockBatch = {
      start: '2026-09-03',
      end: '2026-09-04',
      days: {
        '2026-09-03': { date: '2026-09-03', name: 'Day 1', translation: 'nrsvue' },
        '2026-09-04': { date: '2026-09-04', name: 'Day 2', translation: 'nrsvue' },
      },
    };
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockBatch,
    });

    const manager = new DayCacheManager({ fetchFn, todayFn: () => '2026-09-03' });
    await manager.prefetchBatch('2026-09-03', '2026-09-04');

    expect(fetchFn).toHaveBeenCalledWith('/api/v3/calendar?start=2026-09-03&end=2026-09-04&translation=nrsvue');
    const day1 = await manager.get('2026-09-03');
    const day2 = await manager.get('2026-09-04');
    expect(day1?.name).toBe('Day 1');
    expect(day2?.name).toBe('Day 2');
  });

  it('clearAll removes all pwc-day keys from cache', async () => {
    const manager = new DayCacheManager({ todayFn: () => '2026-09-03' });
    await manager.set('2026-09-03', { date: '2026-09-03', name: 'Day 1' });
    await manager.set('2026-09-04', { date: '2026-09-04', name: 'Day 2' });

    expect(await manager.get('2026-09-03')).not.toBeNull();
    expect(await manager.get('2026-09-04')).not.toBeNull();

    const count = await manager.clearAll();
    expect(count).toBeGreaterThanOrEqual(2);
    expect(await manager.get('2026-09-03')).toBeNull();
    expect(await manager.get('2026-09-04')).toBeNull();
  });

  it('retries background prefetch on transient 502/503 errors', async () => {
    const mockBatch = {
      start: '2026-09-03',
      end: '2026-09-03',
      days: { '2026-09-03': { date: '2026-09-03', name: 'Day 1' } },
    };
    const fetchFn = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => mockBatch });

    const manager = new DayCacheManager({ fetchFn });
    const result = await manager.prefetchBatch('2026-09-03', '2026-09-03');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result).not.toBeNull();
  });

  it('does not retry background prefetch on 404 client error', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    const manager = new DayCacheManager({ fetchFn });
    const result = await manager.prefetchBatch('2026-09-03', '2026-09-03');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });

  it('handles corrupted JSON response in prefetchBatch gracefully without throwing', async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => { throw new Error('Invalid JSON'); },
    });
    const manager = new DayCacheManager({ fetchFn });
    const result = await manager.prefetchBatch('2026-09-03', '2026-09-03');
    expect(result).toBeNull();
  });

  it('evicts cached NRSVue entries outside the ±30-day viewing window even before expiresAt', async () => {
    let fakeToday = '2026-09-03';
    const manager = new DayCacheManager({ todayFn: () => fakeToday });
    await manager.set('2026-09-03', {
      date: '2026-09-03',
      translation: 'nrsvue',
      expiresAt: Date.now() + 30 * 86400000,
    }, 'nrsvue');
    expect(await manager.get('2026-09-03', 'nrsvue')).not.toBeNull();

    // Advance clock past ±30 days even though expiresAt has not elapsed
    fakeToday = '2026-10-05';
    expect(await manager.get('2026-09-03', 'nrsvue')).toBeNull();
  });

  it('clearAll dedupes count if keys are present in both storage and memory fallback', async () => {
    const manager = new DayCacheManager();
    await manager.set('2026-09-03', { date: '2026-09-03', name: 'Day 1' });
    // Intentionally populate the memory fallback with the same key
    manager.memoryFallback.set('pwc-day:nrsvue:2026-09-03', { date: '2026-09-03' });

    const count = await manager.clearAll();
    expect(count).toBe(1);
  });
});

describe('defaultFetch', () => {
  it('injects client telemetry headers and AbortSignal timeout', async () => {
    const origFetch = globalThis.fetch;
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    globalThis.fetch = mockFetch;

    try {
      await defaultFetch('/api/v2/calendar?date=2026-09-03');
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [calledUrl, calledInit] = mockFetch.mock.calls[0];
      expect(calledUrl).toBe('/api/v2/calendar?date=2026-09-03');
      expect(calledInit.headers.get('X-Client-Version')).toBeDefined();
      expect(calledInit.headers.get('X-Client-Platform')).toBe('web');
      expect(calledInit.signal).toBeDefined();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('detects native mobile platforms when running under Capacitor', async () => {
    const origFetch = globalThis.fetch;
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    globalThis.fetch = mockFetch;

    // Simulate Capacitor iOS environment
    // @ts-expect-error mock window plugins
    globalThis.window = {
      // @ts-expect-error mock window plugins
      __pwcPlugins: {
        Capacitor: {
          isNativePlatform: () => true,
          getPlatform: () => 'ios',
        },
      },
    };

    try {
      await defaultFetch('/api/v2/calendar?date=2026-09-03');
      const [, calledInit] = mockFetch.mock.calls[0];
      expect(calledInit.headers.get('X-Client-Platform')).toBe('ios');
    } finally {
      globalThis.fetch = origFetch;
      // @ts-expect-error mock window plugins
      delete globalThis.window;
    }
  });

  it('keeps URLs relative and omits Authorization when placeholders are unreplaced', async () => {
    const origFetch = globalThis.fetch;
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    globalThis.fetch = mockFetch;

    try {
      await defaultFetch('/api/v3/calendar?date=2026-09-12');
      const [calledUrl, calledInit] = mockFetch.mock.calls[0];
      expect(calledUrl).toBe('/api/v3/calendar?date=2026-09-12');
      expect(calledInit.headers.get('Authorization')).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('correctly rewrites URL and attaches Authorization when placeholders are populated', async () => {
    // Dynamically evaluate a version with injected placeholders as make build would
    const fs = await import('fs');
    const path = await import('path');
    const sourceCode = fs.readFileSync(path.resolve(__dirname, '../../web/data-provider.js'), 'utf8');
    const injectedCode = sourceCode
      .replace('__API_ORIGIN__', 'https://api-staging.praywithoutceasing.ca')
      .replace('__EVAL_AUTH_TOKEN__', 'Basic b2ZmaWNlOmRhaWx5');

    const dataUri = 'data:text/javascript;base64,' + Buffer.from(injectedCode).toString('base64');
    const injectedModule = await import(dataUri);

    const origFetch = globalThis.fetch;
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    globalThis.fetch = mockFetch;

    try {
      await injectedModule.defaultFetch('/api/v3/calendar?date=2026-09-12');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = mockFetch.mock.calls[0];
      expect(calledUrl).toBe('https://api-staging.praywithoutceasing.ca/api/v3/calendar?date=2026-09-12');
      expect(calledInit.headers.get('Authorization')).toBe('Basic b2ZmaWNlOmRhaWx5');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('normalizes trailing slash in originPlaceholder and preserves caller Authorization', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const sourceCode = fs.readFileSync(path.resolve(__dirname, '../../web/data-provider.js'), 'utf8');
    const injectedCode = sourceCode
      .replace('__API_ORIGIN__', 'https://api-staging.praywithoutceasing.ca///')
      .replace('__EVAL_AUTH_TOKEN__', 'Basic b2ZmaWNlOmRhaWx5');

    const dataUri = 'data:text/javascript;base64,' + Buffer.from(injectedCode).toString('base64');
    const injectedModule = await import(dataUri);

    const origFetch = globalThis.fetch;
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    globalThis.fetch = mockFetch;

    try {
      await injectedModule.defaultFetch('/api/v3/calendar?date=2026-09-12', {
        headers: { Authorization: 'Bearer custom_token' },
      });
      const [calledUrl, calledInit] = mockFetch.mock.calls[0];
      expect(calledUrl).toBe('https://api-staging.praywithoutceasing.ca/api/v3/calendar?date=2026-09-12');
      expect(calledInit.headers.get('Authorization')).toBe('Bearer custom_token');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('Cloudflare Worker metadata and endpoints', () => {
  // Dynamically import worker.js
  it('returns version, commit, and environment metadata on /api/version', async () => {
    const workerModule = await import('../../infra/cloudflare/worker.js');
    const worker = workerModule.default;

    const env = {
      ENVIRONMENT: 'production',
      GIT_COMMIT: 'testcommit123',
      BASIC_AUTH: 'Basic dGVzdDp0ZXN0',
    };

    const req = new Request('https://api.pwc.local/api/version', {
      headers: { Authorization: 'Basic dGVzdDp0ZXN0' },
    });
    const res = await worker.fetch(req, env);

    expect(res.status).toBe(200);
    expect(res.headers.get('X-API-Version')).toBe('3.0.0');
    expect(res.headers.get('X-Git-Commit')).toBe('testcommit123');
    expect(res.headers.get('X-Environment')).toBe('production');
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('X-Git-Commit');

    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.apiVersion).toBe('3.0.0');
    expect(body.commit).toBe('testcommit123');
    expect(body.environment).toBe('production');
  });

  it('supports /api/v2/version as well', async () => {
    const workerModule = await import('../../infra/cloudflare/worker.js');
    const worker = workerModule.default;

    const env = {
      ENVIRONMENT: 'staging',
      GIT_COMMIT: 'stagcommit456',
      BASIC_AUTH: 'Basic dGVzdDp0ZXN0',
    };

    const req = new Request('https://api.pwc.local/api/v2/version', {
      headers: { Authorization: 'Basic dGVzdDp0ZXN0' },
    });
    const res = await worker.fetch(req, env);

    expect(res.status).toBe(200);
    expect(res.headers.get('X-API-Version')).toBe('2.0.0');
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.apiVersion).toBe('2.0.0');
    expect(body.commit).toBe('stagcommit456');
    expect(body.environment).toBe('staging');
  });

  it('injects version, commit, and environment headers on error responses', async () => {
    const workerModule = await import('../../infra/cloudflare/worker.js');
    const worker = workerModule.default;

    const env = {
      ENVIRONMENT: 'production',
      GIT_COMMIT: 'prodcommit789',
      BASIC_AUTH: 'Basic dGVzdDp0ZXN0',
    };

    const req = new Request('https://api.pwc.local/api/v2/calendar', {
      headers: { Authorization: 'Basic dGVzdDp0ZXN0' },
    }); // Missing date parameter -> 400
    const res = await worker.fetch(req, env);

    expect(res.status).toBe(400);
    expect(res.headers.get('X-API-Version')).toBe('2.0.0');
    expect(res.headers.get('X-Git-Commit')).toBe('prodcommit789');
    expect(res.headers.get('X-Environment')).toBe('production');
  });
});

describe('Privacy-preserving monthly MAU token', () => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  function makeStorage() {
    const store = {};
    return {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
      clear: () => { Object.keys(store).forEach(k => delete store[k]); },
      key: (i) => Object.keys(store)[i] ?? null,
      get length() { return Object.keys(store).length; },
    };
  }

  it('generates once per month, suppresses duplicates after reporting, and rotates next month', () => {
    const storage = makeStorage();
    const idNov = getPendingMauId(storage, '2026-11');
    expect(idNov).toMatch(UUID_RE);
    expect(getPendingMauId(storage, '2026-11')).toBe(idNov);

    markMauReported(storage, '2026-11');
    expect(getPendingMauId(storage, '2026-11')).toBeNull();

    const idDec = getPendingMauId(storage, '2026-12');
    expect(idDec).toMatch(UUID_RE);
    expect(idDec).not.toBe(idNov);
  });

  it('defaultFetch attaches X-Client-Mau-Id once per month on calendar API calls only', async () => {
    const origFetch = globalThis.fetch;
    const hadLs = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
    const origLs = globalThis.localStorage;
    const mockStorage = makeStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
    const mockFetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    globalThis.fetch = mockFetch;

    try {
      await defaultFetch('/api/v3/calendar?date=2026-11-29');
      await defaultFetch('/api/v3/calendar?date=2026-11-30');
      await defaultFetch('data/offices.json');

      expect(mockFetch).toHaveBeenCalledTimes(3);
      const firstHeaders = mockFetch.mock.calls[0][1].headers;
      const secondHeaders = mockFetch.mock.calls[1][1].headers;
      const staticHeaders = mockFetch.mock.calls[2][1].headers;

      expect(firstHeaders.get('X-Client-Mau-Id')).toMatch(UUID_RE);
      expect(secondHeaders.get('X-Client-Mau-Id')).toBeNull();
      expect(staticHeaders.get('X-Client-Mau-Id')).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
      if (hadLs) {
        Object.defineProperty(globalThis, 'localStorage', { value: origLs, configurable: true, writable: true });
      } else {
        delete globalThis.localStorage;
      }
    }
  });

  it('enforces temporal window in native Capacitor apps even when hosted at localhost', () => {
    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const origWindow = globalThis.window;
    // @ts-expect-error test mock
    globalThis.window = {
      location: { hostname: 'localhost', search: '' },
      // @ts-expect-error test mock
      __pwcPlugins: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } },
    };
    try {
      const manager = new DayCacheManager();
      expect(manager.unrestricted).toBe(false);
    } finally {
      if (hadWindow) {
        globalThis.window = origWindow;
      } else {
        // @ts-expect-error test mock
        delete globalThis.window;
      }
    }
  });
});




