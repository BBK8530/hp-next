/**
 * 把 UI 测试与 PDF UI 测试的产物上传到 Cloudflare R2，并生成指向 R2 的报告。
 * 凭证从项目根目录 .env 读取（.env 已加入 .gitignore）。
 *
 * 用法（在仓库根目录执行）：
 *   node tools/r2-upload.mjs            # 全量覆盖上传（不跳过远端已有），并生成 index.online.html
 *   node tools/r2-upload.mjs --incremental  # 仅上传本地清单或远端 ETag 不一致的文件
 *   node tools/r2-upload.mjs --dry-run  # 只看要传哪些文件，不上传
 *   node tools/r2-upload.mjs --only=props-ui,pdf-consistency-ui
 *   node tools/r2-upload.mjs --concurrency=8
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { S3Client, PutObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';

const ROOT = path.resolve(import.meta.dirname, '..');
const argv = process.argv.slice(2);
const arg = (name, def) =>
  argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;
const DRY_RUN = argv.includes('--dry-run');
const INCREMENTAL = argv.includes('--incremental');
const NO_REWRITE = argv.includes('--no-rewrite');
const CONCURRENCY = Math.max(1, Number(arg('concurrency', '16')));
const ONLY = arg('only', '') ? arg('only', '').split(',').map((s) => s.trim()) : null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
};
const IGNORE_FILE = /\.(log|py|miora)$/i;
const MANIFEST = path.join(ROOT, '.tmp/r2-upload-manifest.json');

async function loadEnv() {
  const text = await fs.readFile(path.join(ROOT, '.env'), 'utf8');
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  const required = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length) throw new Error(`.env 缺少：${missing.join(', ')}`);
  return env;
}

const env = await loadEnv();
const BUCKET = env.R2_BUCKET;
const BASE = env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
const client = new S3Client({
  region: 'auto',
  endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
  forcePathStyle: true,
  maxAttempts: 3,
});

async function scanDir(name) {
  const dir = path.join(ROOT, '.tmp', name);
  const out = [];
  async function walk(cur) {
    let entries;
    try { entries = await fs.readdir(cur, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) { await walk(full); continue; }
      if (IGNORE_FILE.test(e.name) || e.name.endsWith('.online.html') || e.name === '.DS_Store') continue;
      const st = await fs.stat(full);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      out.push({ abs: full, key: `${name}/${rel}`, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  await walk(dir);
  return out;
}

const ALL_DIRS = ['props-ui', 'pdf-consistency-ui', 'pdf-consistency'];
const DIRS = ONLY ? ALL_DIRS.filter((d) => ONLY.includes(d)) : ALL_DIRS;
if (!DIRS.length) throw new Error(`没有选中的目录：${ONLY?.join(',')}`);
let files = [];
for (const d of DIRS) files.push(...await scanDir(d));

const totalBytes = files.reduce((s, f) => s + f.size, 0);
console.log(`待检查 ${files.length} 个文件，${(totalBytes / 1e6).toFixed(1)} MB，桶 ${BUCKET}，并发 ${CONCURRENCY}`);
if (DRY_RUN) {
  for (const f of files.slice(0, 20)) console.log(' ', f.key, `${(f.size / 1e3).toFixed(1)} KB`);
  if (files.length > 20) console.log(` ... 其余 ${files.length - 20} 个`);
  process.exit(0);
}

async function remoteObjects() {
  const map = new Map();
  let token;
  for (;;) {
    const res = await client.send(new ListObjectsV2Command({
      Bucket: BUCKET,
      ContinuationToken: token,
    }));
    for (const o of res.Contents ?? []) {
      map.set(o.Key, { size: o.Size ?? 0, etag: (o.ETag ?? '').replace(/"/g, '') });
    }
    if (!res.IsTruncated || !res.NextContinuationToken) break;
    token = res.NextContinuationToken;
  }
  return map;
}

let manifest = { files: {} };
if (INCREMENTAL) {
  try { manifest = JSON.parse(await fs.readFile(MANIFEST, 'utf8')); } catch {}
}
const remote = INCREMENTAL ? await remoteObjects() : new Map();
console.log(INCREMENTAL ? `远端已有 ${remote.size} 个对象` : '全量覆盖上传：不跳过远端已有对象');

function md5(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

const pending = [];
const skipped = [];
for (const f of files) {
  const saved = manifest.files?.[f.key];
  if (INCREMENTAL && saved && saved.size === f.size && saved.mtimeMs === f.mtimeMs) {
    skipped.push(f);
    continue;
  }
  const r = remote.get(f.key);
  if (INCREMENTAL && r && r.size === f.size && /^[a-f0-9]{32}$/i.test(r.etag)) {
    const etag = md5(await fs.readFile(f.abs));
    if (etag === r.etag) {
      manifest.files[f.key] = { size: f.size, mtimeMs: f.mtimeMs, etag };
      skipped.push(f);
      continue;
    }
  }
  pending.push(f);
}
console.log(`本次上传 ${pending.length} 个，跳过 ${skipped.length} 个`);

let done = 0;
let failed = 0;
const started = Date.now();
const failures = [];
let cursor = 0;

async function uploadOne(f) {
  const body = await fs.readFile(f.abs);
  const etag = md5(body);
  await client.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: f.key,
    Body: body,
    ContentType: MIME[path.extname(f.abs).toLowerCase()] ?? 'application/octet-stream',
    CacheControl: 'public, max-age=3600',
  }));
  manifest.files[f.key] = { size: f.size, mtimeMs: f.mtimeMs, etag };
}

async function worker() {
  while (cursor < pending.length) {
    const f = pending[cursor++];
    try {
      await uploadOne(f);
    } catch (e) {
      failed++;
      failures.push({ key: f.key, error: String(e?.message ?? e) });
    }
    done++;
    if (done % 200 === 0 || done === pending.length) {
      console.log(`[${done}/${pending.length}] ${((Date.now() - started) / 1000).toFixed(0)}s · 失败 ${failed}`);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, pending.length)) }, () => worker()));
await fs.mkdir(path.dirname(MANIFEST), { recursive: true });
await fs.writeFile(MANIFEST, JSON.stringify({ updatedAt: new Date().toISOString(), files: manifest.files }, null, 2));

if (failures.length) {
  console.log('\n失败明细：');
  for (const x of failures.slice(0, 20)) console.log(' ', x.key, x.error);
  if (failures.length > 20) console.log(` ... 其余 ${failures.length - 20} 条`);
}

/** 把报告里的相对路径换成 R2 完整地址，另存为 *.online.html */
async function rewriteReports() {
  const htmls = files.filter((f) => f.abs.endsWith('.html') && !f.key.endsWith('.online.html'));
  let count = 0;
  for (const f of htmls) {
    let html = await fs.readFile(f.abs, 'utf8');
    const dir = path.posix.dirname(f.key);
    const absUrl = (rel) => {
      if (/^(https?:|#|data:|mailto:)/i.test(rel)) return rel;
      return `${BASE}/${path.posix.normalize(path.posix.join(dir, rel))}`;
    };
    html = html.replace(/\b(src|href)="([^"]+)"/g, (_, attr, val) => `${attr}="${absUrl(val)}"`);
    html = html.replace(/window\.__PV_DATA__=(\{[\s\S]*?\});<\/script>/g, (_, json) => {
      const data = JSON.parse(json);
      for (const c of Object.values(data.cases ?? {})) {
        for (const row of c.files ?? []) {
          for (let i = 0; i < row.length; i++) row[i] = absUrl(row[i]);
        }
      }
      return `window.__PV_DATA__=${JSON.stringify(data).replace(/</g, '\\u003c')};</script>`;
    });
    const out = f.abs.replace(/\.html$/, '.online.html');
    await fs.writeFile(out, html);
    count++;
  }
  return count;
}

let rewritten = 0;
if (!NO_REWRITE && failed === 0) rewritten = await rewriteReports();

console.log(`\n完成：上传 ${done - failed}，跳过 ${skipped.length}，失败 ${failed}，耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
if (rewritten) console.log(`生成线上版报告 ${rewritten} 份（*.online.html，未上传）`);
console.log('线上入口：');
for (const d of DIRS) {
  const entry = path.join(ROOT, '.tmp', d, 'index.html');
  try { await fs.access(entry); console.log(`  ${BASE}/${d}/index.html`); } catch {}
}
