import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '../api/status.js';

type MockRes = {
  statusCode: number;
  headers: Record<string, unknown>;
  body: unknown;
  setHeader: (k: string, v: unknown) => void;
  end: (s?: string) => void;
};

function makeRes(): MockRes {
  const res: MockRes = {
    statusCode: 0,
    headers: {},
    body: undefined,
    setHeader(k, v) {
      res.headers[k.toLowerCase()] = v;
    },
    end(s) {
      res.body = s ? JSON.parse(s) : undefined;
    },
  };
  return res;
}

function makeReq(method: string, opts: { auth?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.auth) headers.authorization = opts.auth;
  return { method, headers, body: opts.body } as unknown as Parameters<typeof handler>[0];
}

const fetchMock = vi.fn();

function mockRedis(result: unknown, ok = true, status = 200) {
  fetchMock.mockResolvedValue({
    ok,
    status,
    json: async () => (ok ? { result } : { error: 'boom' }),
  });
}

async function call(req: Parameters<typeof handler>[0]) {
  const res = makeRes();
  await handler(req, res);
  return res;
}

describe('api/status（Upstash REST 测试状态接口）', () => {
  beforeEach(() => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://db.example.upstash.io/';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'redis-token';
    process.env.STATUS_TOKEN = 'secret';
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    delete process.env.STATUS_TOKEN;
  });

  it('GET 读取全部状态，兼容扁平数组并过滤非法值', async () => {
    mockRedis(['A-01', 'pass', 'B-02', 'fail', 'C-03', 'bogus']);
    const res = await call(makeReq('GET'));
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, state: { 'A-01': 'pass', 'B-02': 'fail' } });
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe('https://db.example.upstash.io/hgetall/hp-manual-cases-v1');
    expect(init.headers.Authorization).toBe('Bearer redis-token');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('GET 兼容对象形状的 HGETALL 结果', async () => {
    mockRedis({ 'A-01': 'pass', 'X': 'bad' });
    const res = await call(makeReq('GET'));
    expect(res.body).toEqual({ ok: true, state: { 'A-01': 'pass' } });
  });

  it('支持 Vercel Storage 注入的 KV_REST_API_URL/TOKEN 命名', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.KV_REST_API_URL = 'https://kv.example.upstash.io';
    process.env.KV_REST_API_TOKEN = 'kv-token';
    mockRedis(['A-01', 'pass']);
    const res = await call(makeReq('GET'));
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, state: { 'A-01': 'pass' } });
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe('https://kv.example.upstash.io/hgetall/hp-manual-cases-v1');
    expect(init.headers.Authorization).toBe('Bearer kv-token');
  });

  it('PUT 未带口令返回 401 且不访问存储', async () => {
    const res = await call(makeReq('PUT', { body: { id: 'A-01', status: 'pass' } }));
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('PUT 口令错误返回 401', async () => {
    const res = await call(makeReq('PUT', { auth: 'Bearer nope', body: { id: 'A-01', status: 'pass' } }));
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('PUT 通过时按条 HSET 写回', async () => {
    mockRedis(1);
    const res = await call(makeReq('PUT', { auth: 'Bearer secret', body: { id: 'A-01', status: 'pass' } }));
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, id: 'A-01', status: 'pass' });
    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string }];
    expect(url).toBe('https://db.example.upstash.io/hset/hp-manual-cases-v1/A-01/pass');
    expect(init.method).toBe('POST');
  });

  it('PUT 支持字符串 body（未预解析）', async () => {
    mockRedis(1);
    const res = await call(makeReq('PUT', {
      auth: 'Bearer secret',
      body: JSON.stringify({ id: 'B-02', status: 'fail' }),
    }));
    expect(res.statusCode).toBe(200);
    expect((fetchMock.mock.calls[0] as [string])[0]).toContain('/hset/hp-manual-cases-v1/B-02/fail');
  });

  it('PUT status=none 走 HDEL 清除单条', async () => {
    mockRedis(1);
    const res = await call(makeReq('PUT', { auth: 'Bearer secret', body: { id: 'A-01', status: 'none' } }));
    expect(res.statusCode).toBe(200);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
      'https://db.example.upstash.io/hdel/hp-manual-cases-v1/A-01',
    );
  });

  it('PUT 非法 id/status 返回 400', async () => {
    const badId = await call(makeReq('PUT', { auth: 'Bearer secret', body: { id: '  ', status: 'pass' } }));
    expect(badId.statusCode).toBe(400);
    const badStatus = await call(makeReq('PUT', { auth: 'Bearer secret', body: { id: 'A-01', status: 'maybe' } }));
    expect(badStatus.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('DELETE 带口令清空整个 Hash', async () => {
    mockRedis(1);
    const res = await call(makeReq('DELETE', { auth: 'Bearer secret' }));
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
      'https://db.example.upstash.io/del/hp-manual-cases-v1',
    );
  });

  it('DELETE 未带口令返回 401', async () => {
    const res = await call(makeReq('DELETE'));
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('未配置 STATUS_TOKEN 时写接口返回 503', async () => {
    delete process.env.STATUS_TOKEN;
    const res = await call(makeReq('PUT', { auth: 'Bearer anything', body: { id: 'A-01', status: 'pass' } }));
    expect(res.statusCode).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('未配置 Upstash 环境变量时返回 503', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    const res = await call(makeReq('GET'));
    expect(res.statusCode).toBe(503);
  });

  it('OPTIONS 预检返回 204 与 CORS 头', async () => {
    const res = await call(makeReq('OPTIONS'));
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(String(res.headers['access-control-allow-methods'])).toContain('PUT');
  });

  it('不支持的 method 返回 405', async () => {
    const res = await call(makeReq('PATCH'));
    expect(res.statusCode).toBe(405);
  });
});
