/**
 * 用旧引擎（hiprint.bundle.js）批量生成黄金样本：
 *   fixtures/templates/*.json  ->  fixtures/golden/<id>/{full.html, screenshot.png, meta.json}
 *
 * 这一步是「以旧引擎为 oracle」的唯一依据。之后新内核每改一次都跑 golden:diff。
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '../..');
const LEGACY = path.resolve(ROOT, '../hiprint-src/src/hiprint');
const FIXTURES = path.resolve(ROOT, 'fixtures/templates');
const GOLDEN = path.resolve(ROOT, 'fixtures/golden');
const CHROME = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

function resolveRequest(urlPath) {
  if (urlPath === '/' || urlPath === '/index.html') {
    return path.join(ROOT, 'tools/golden/harness.html');
  }
  if (urlPath.startsWith('/vendor/')) {
    const name = urlPath.slice('/vendor/'.length);
    if (name === 'hiprint.legacy.js') return path.join(ROOT, 'tools/golden/vendor/hiprint.legacy.js');
    if (name === 'print-lock.css') {
      return path.join(ROOT, 'node_modules/vue-plugin-hiprint/dist/print-lock.css');
    }
    return path.join(LEGACY, name);
  }
  if (urlPath.startsWith('/fixtures/templates/')) {
    return path.join(FIXTURES, urlPath.slice('/fixtures/templates/'.length));
  }
  return null;
}

async function startServer() {
  const server = http.createServer(async (req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolveRequest(urlPath);
    if (!file) { res.writeHead(404).end('not found'); return; }
    try {
      const buf = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(buf);
    } catch (e) {
      res.writeHead(404).end(`not found: ${urlPath}`);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port };
}

async function main() {
  await fs.mkdir(GOLDEN, { recursive: true });

  // 以目录为准（含官方 8 个、自造的 all-elements 与 tall-row 边界样本）
  const ids = (await fs.readdir(FIXTURES))
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .map((f) => f.replace(/\.json$/, ''))
    .sort();

  const { server, port } = await startServer();
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 1400, deviceScaleFactor: 1 });

  const logs = [];
  page.on('console', (m) => logs.push(`[console.${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForFunction('window.__hp && window.__hp.ready', { timeout: 30000 });
  console.log('engine version:', await page.evaluate('window.__hp.version || "n/a"'));

  const report = [];
  for (const id of ids) {
    const raw = await fs.readFile(path.join(FIXTURES, `${id}.json`), 'utf8');
    const fixture = JSON.parse(raw);
    const outDir = path.join(GOLDEN, id);
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(path.join(outDir, 'template.json'), JSON.stringify(fixture.json, null, 2));
    await fs.writeFile(path.join(outDir, 'data.json'), JSON.stringify(fixture.printData, null, 2));

    const res = await page.evaluate((f) => window.__hp.snapshot(f), fixture);
    const meta = { id, name: fixture.name ?? id, generatedAt: new Date().toISOString() };

    if (!res.ok) {
      meta.ok = false;
      meta.error = res.error;
      await fs.writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
      report.push({ id, ok: false, error: res.error.split('\n')[0] });
      console.log(`[FAIL] ${id}: ${res.error.split('\n')[0]}`);
      continue;
    }

    await fs.writeFile(path.join(outDir, 'full.html'), res.html, 'utf8');

    // 截图：把 HTML 挂进 stage 后按实际尺寸裁图
    let size = null;
    try {
      size = await page.evaluate((html) => window.__hp.mount(html), res.html);
      await new Promise((r) => setTimeout(r, 150));
      const stage = await page.$('#stage');
      await stage.screenshot({ path: path.join(outDir, 'screenshot.png'), captureBeyondViewport: true });
    } catch (e) {
      meta.screenshotError = String(e.message ?? e);
    }

    meta.ok = true;
    meta.htmlBytes = Buffer.byteLength(res.html);
    meta.elements = (res.html.match(/hiprint-printElement\b/g) ?? []).length;
    meta.papers = (res.html.match(/hiprint-printPaper\b/g) ?? []).length;
    meta.size = size;
    await fs.writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));

    report.push({ id, ok: true, bytes: meta.htmlBytes, elements: meta.elements, papers: meta.papers });
    console.log(
      `[ok] ${id.padEnd(14)} html=${String(meta.htmlBytes).padStart(7)}B elements=${String(meta.elements).padStart(3)} papers=${meta.papers}`,
    );
  }

  await fs.writeFile(
    path.join(GOLDEN, '_report.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), report }, null, 2),
  );

  if (logs.length) {
    await fs.writeFile(path.join(GOLDEN, '_console.log'), logs.join('\n'), 'utf8');
    const errors = logs.filter((l) => /pageerror|console\.error/.test(l));
    console.log(`\n浏览器控制台：${logs.length} 条，其中 error ${errors.length} 条 -> fixtures/golden/_console.log`);
    errors.slice(0, 5).forEach((l) => console.log('  ', l.slice(0, 160)));
  }

  await browser.close();
  server.close();

  const failed = report.filter((r) => !r.ok);
  console.log(`\n完成：${report.length - failed.length}/${report.length} 成功`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
