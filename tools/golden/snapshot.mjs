/**
 * 用参照实现生成「缓存快照」：fixtures/templates/*.json -> fixtures/golden/<id>/{full.html,meta.json,...}
 *
 * 注意定位：**这不是判据，只是缓存**。
 * `golden:diff` 默认在同一台机器、同一次运行里把参照实现现跑一遍（--live），
 * 所以入库的 full.html 即使过期、即使是在别的机器（别的字体）上生成的，
 * 也不会影响一致性结论。快照的价值有两个：
 *   1. 离线/无 Chrome 环境下还能粗略回看参照实现当时输出的样子；
 *   2. 出问题时人肉对照用（截图 + HTML 原文）。
 *
 * 因此它写的是「本机当前参照实现」的结果，提交与否都不影响 golden:check。
 * 真要提交，请确认生成环境（字体、Chrome 版本）对团队可见，否则只会误导。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { openLegacy } from './legacy-runner.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const FIXTURES = path.join(ROOT, 'fixtures/templates');
const GOLDEN = process.env.GOLDEN_DIR
  ? path.resolve(process.env.GOLDEN_DIR)
  : path.join(ROOT, 'fixtures/golden');
const SCREENSHOT = !process.argv.includes('--no-screenshot');
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);

async function main() {
  await fs.mkdir(GOLDEN, { recursive: true });

  const ids = (await fs.readdir(FIXTURES))
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .map((f) => f.replace(/\.json$/, ''))
    .filter((id) => !ONLY || id === ONLY)
    .sort();

  const legacy = await openLegacy();
  console.log(`参照实现版本：${legacy.version}  ->  ${path.relative(ROOT, GOLDEN)}`);

  const report = [];
  for (const id of ids) {
    const fixture = JSON.parse(await fs.readFile(path.join(FIXTURES, `${id}.json`), 'utf8'));
    const outDir = path.join(GOLDEN, id);
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(path.join(outDir, 'template.json'), JSON.stringify(fixture.json, null, 2));
    await fs.writeFile(path.join(outDir, 'data.json'), JSON.stringify(fixture.printData, null, 2));

    const res = await legacy.render(fixture);
    const meta = { id, name: fixture.name ?? id, generatedAt: new Date().toISOString() };

    if (!res.ok) {
      meta.ok = false;
      meta.error = res.error;
      await fs.writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
      await fs.rm(path.join(outDir, 'full.html'), { force: true });
      report.push({ id, ok: false, error: res.error.split('\n')[0] });
      console.log(`[FAIL] ${id}: ${res.error.split('\n')[0]}`);
      continue;
    }

    await fs.writeFile(path.join(outDir, 'full.html'), res.html, 'utf8');

    let size = null;
    if (SCREENSHOT) {
      try {
        size = await legacy.mount(res.html);
        await new Promise((r) => setTimeout(r, 150));
        await legacy.screenshot(path.join(outDir, 'screenshot.png'));
      } catch (e) {
        meta.screenshotError = String(e?.message ?? e);
      }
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

  const errors = legacy.logs.filter((l) => /pageerror|console\.error/.test(l));
  if (errors.length) {
    console.log(`\n浏览器控制台 error ${errors.length} 条（前 5 条）`);
    errors.slice(0, 5).forEach((l) => console.log('  ', l.slice(0, 160)));
  }

  await legacy.close();

  const failed = report.filter((r) => !r.ok);
  console.log(`\n完成：${report.length - failed.length}/${report.length} 成功`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
