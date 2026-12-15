/**
 * 手动测试用例状态接口（Vercel Serverless Function + Upstash Redis REST）。
 *
 *   GET    /api/status   读取全部状态 { [caseId]: 'pass' | 'fail' }
 *   PUT    /api/status   写单条 { id, status: 'pass' | 'fail' | 'none' }，需要口令
 *   DELETE /api/status   清空全部状态，需要口令
 *
 * 环境变量：
 *   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN  或
 *   KV_REST_API_URL / KV_REST_API_TOKEN                （Vercel Storage 的 Upstash 集成自动注入，两种命名都认）
 *   STATUS_TOKEN   写接口口令；未配置时写接口返回 503（避免裸奔）
 *   STATUS_HASH_KEY  可选，默认 hp-manual-cases-v1
 *
 * 数据存 Redis Hash：field = 用例编号，value = pass / fail；清除即 HDEL。
 * 按条 HSET/HDEL，不同人同时改不同用例不会互相覆盖。
 */
const HASH_KEY = process.env.STATUS_HASH_KEY || 'hp-manual-cases-v1';
const VALID = new Set(['pass', 'fail']);

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  // 部署后与页面同源；这里放开 CORS 方便本地 dev 页直接用 ?statusApi= 指向线上接口
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS');
  res.end(JSON.stringify(body));
}

function upstashEnv() {
  // Vercel Storage 的 Upstash 集成注入 KV_REST_API_URL / KV_REST_API_TOKEN；
  // Upstash 原生集成注入 UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN。两套都认。
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  if (!url || !token) return null;
  return { url, token };
}

async function redis(command, args = [], method = 'GET') {
  const env = upstashEnv();
  if (!env) {
    const e = new Error('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN 未配置');
    e.code = 'NO_STORE';
    throw e;
  }
  const path = [command, ...args.map((a) => encodeURIComponent(String(a)))].join('/');
  const r = await fetch(`${env.url}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.token}` },
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || (data && data.error)) {
    throw new Error((data && data.error) || `Upstash HTTP ${r.status}`);
  }
  return data ? data.result : null;
}

/** HGETALL 的 result 可能是扁平数组（RESP2）或对象（RESP3），统一成状态表并过滤非法值 */
function hashToState(result) {
  const out = {};
  if (!result) return out;
  if (Array.isArray(result)) {
    for (let i = 0; i + 1 < result.length; i += 2) {
      const k = String(result[i]);
      const v = String(result[i + 1]);
      if (VALID.has(v)) out[k] = v;
    }
    return out;
  }
  if (typeof result === 'object') {
    for (const [k, v] of Object.entries(result)) {
      if (VALID.has(String(v))) out[k] = String(v);
    }
  }
  return out;
}

/** 写接口鉴权：ok / bad / unset */
function authOf(req) {
  const expected = process.env.STATUS_TOKEN || '';
  if (!expected) return 'unset';
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(String(h));
  return m && m[1].trim() === expected ? 'ok' : 'bad';
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') return req.body;
    try { return JSON.parse(String(req.body)); } catch { return null; }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export default async function handler(req, res) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return send(res, 204, {});
  try {
    if (method === 'GET') {
      const result = await redis('hgetall', [HASH_KEY]);
      return send(res, 200, { ok: true, state: hashToState(result) });
    }
    if (method === 'PUT' || method === 'POST') {
      const auth = authOf(req);
      if (auth === 'unset') return send(res, 503, { ok: false, error: '服务端未配置 STATUS_TOKEN，写接口已禁用' });
      if (auth !== 'ok') return send(res, 401, { ok: false, error: '口令错误' });
      const body = await readBody(req);
      const id = body && typeof body.id === 'string' ? body.id.trim() : '';
      const status = body && typeof body.status === 'string' ? body.status : '';
      if (!id) return send(res, 400, { ok: false, error: '缺少用例 id' });
      if (status !== 'none' && !VALID.has(status)) {
        return send(res, 400, { ok: false, error: 'status 只能是 pass / fail / none' });
      }
      if (status === 'none') await redis('hdel', [HASH_KEY, id], 'POST');
      else await redis('hset', [HASH_KEY, id, status], 'POST');
      return send(res, 200, { ok: true, id, status });
    }
    if (method === 'DELETE') {
      const auth = authOf(req);
      if (auth === 'unset') return send(res, 503, { ok: false, error: '服务端未配置 STATUS_TOKEN，写接口已禁用' });
      if (auth !== 'ok') return send(res, 401, { ok: false, error: '口令错误' });
      await redis('del', [HASH_KEY], 'POST');
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (e) {
    const noStore = e && e.code === 'NO_STORE';
    return send(res, noStore ? 503 : 502, { ok: false, error: String((e && e.message) || e) });
  }
}
