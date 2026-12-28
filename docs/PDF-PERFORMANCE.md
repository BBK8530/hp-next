# PDF 生成性能测试报告

## 一、测试计划

1. 做一份包含全部 12 类内置元素的模板：文本、长文本、图片（静态一张 + 异步一张）、表格、条形码、二维码、电子印章、横线、竖线、矩形、椭圆、HTML。全部使用常规配置，A4 纵向，除表格外都设为每页重复。
2. 图片异步处理：模板里第二张图片的地址写 `async://photo-0001`，渲染时传入 `resolveImageSrc`，每次模拟等待 120ms 后返回 PNG 地址。同一份模板共 2 次异步解析，并行执行。
3. 页数由明细表的数据行数推动，自然分页；每档先用布局结果校准行数，保证实际页数与档位一致。
4. 档位：10 页连跑 3 次取平均；50 页起每次加 50 页，直到失败或超时；每次只生成光栅 PDF。
5. 每档都把生成的 PDF 保存到 `perf-output/`，文件名按「类型-页数」命名，10 页三次分别带 `-run2` / `-run3`。

## 二、测试环境

- 2026-12-23，Windows，本机 Chrome（headless，6GB 堆上限），开发服务 `http://127.0.0.1:5188`。
- 浏览器内直接调用 `renderTemplate`、`renderPdf`，与页面 PDF 导出走同一套函数。
- 统计规则：
  - `布局耗时`：`renderTemplate` 整体耗时，含 120ms 模拟异步图片等待、代码属性编译、表格分页和 HTML 拼接。
  - `PDF 耗时`：只算 `renderPdf`，不含布局。
  - `总耗时`：单次测试从布局到 PDF 生成完成，含把 PDF 保存到磁盘。
  - `极限`定义：单次 PDF 生成在 300 秒内能完成的最大页数；超时即停止加压。

## 三、10 页三次平均

| 第 1 次 | 第 2 次 | 第 3 次 | 平均 PDF 耗时 | 平均布局耗时 | 平均总耗时 | 单份体积 |
| --- | --- | --- | --- | --- | --- | --- |
| 2786ms | 2653ms | 2576ms | **2672ms**（267ms/页） | 189ms | 3025ms | 5.14 MB |

## 四、50 页起每次加 50 页（300 秒上限）

| 页数 | 数据行数 | 布局耗时 | PDF 耗时 | 每页平均 | 体积 | 总耗时 |
| --- | --- | --- | --- | --- | --- | --- |
| 50 | 2054 | 332ms | 19866ms | 397ms | 20.15 MB | 20.70s |
| 100 | 4149 | 430ms | 66148ms | 661ms | 40.99 MB | 67.57s |
| 150 | 6285 | 612ms | 138715ms | 925ms | 62.11 MB | 140.79s |
| 200 | 8380 | 696ms | 232916ms | 1165ms | 82.93 MB | 235.63s |
| 250 | 10475 | — | 超时（>300s） | — | — | 300.01s |

每页耗时随总页数明显上涨：10 页时 267ms/页，200 页时涨到 1165ms/页，时间不是按页数直线增长。

## 五、极限页数

| 最大成功页数 | PDF 耗时 | 体积 | 下一档结果 |
| --- | --- | --- | --- |
| **200 页**（8380 行） | 232.92s | 82.93 MB | 250 页超过 300 秒超时 |

注意：此时 PDF 体积已经较大，打开和翻页也会变慢；这里的「极限」只表示本次这台机器上能生成出来，不代表阅读体验良好。

## 六、分组截图优化与复测

按「画布能放几页就一次截几页」的思路改了 `packages/render-html/src/pdf.ts`：

- 先用单页的像素尺寸和倍率算出 `cols`（16384 / 单页宽）、`rows`（16384 / 单页高），再按画布面积上限 268435456 像素算出一组最多几页，取三者最小值，实际按页尺寸一致与否分组。
- 把这一组页排进一个网格容器，只让当前组留在文档里，调用一次 `html2canvas` 截成整张画布，再按格子切成每页 JPEG。
- 新增 `batch`（默认 true）和 `maxBatchPages`（限制单组页数）两个选项，传 `batch: false` 可回到原来的逐页方式。
- 本模板倍率 1.5 时单页 1191×1685 像素，一组最多 117 页（13 列 × 9 行），画布约 15483×15160 像素。

**画面核对**：10 页模板分别用逐页（`batch: false`）和分组（`batch: true`）生成，逐页解出每页内嵌 JPEG 比像素，最大平均像素差 0.059/255（仅 JPEG 取整差异），页数、体积一致。分组耗时 805ms，逐页 2364ms。

**优化后逐档结果（300 秒上限，PDF 存在 `perf-output/batch/`）**

| 页数 | 原耗时 | 优化后耗时 | 提速 | 原体积 | 优化后体积 | 分组数 |
| --- | --- | --- | --- | --- | --- | --- |
| 10（3 次平均） | 2672ms | 930ms | 2.9 倍 | 5.14 MB | 5.14 MB | 1 组 |
| 50 | 19.87s | 3.59s | 5.5 倍 | 20.15 MB | 19.72 MB | 1 组 |
| 100 | 66.15s | 6.99s | 9.5 倍 | 40.99 MB | 40.89 MB | 1 组 |
| 150 | 138.72s | 10.54s | 13.2 倍 | 62.11 MB | 61.71 MB | 2 组 |
| 200 | 232.92s | 14.01s | 16.6 倍 | 82.93 MB | 82.62 MB | 2 组 |
| 250 | 超时（>300s） | 17.60s | >17 倍 | — | 103.57 MB | 3 组 |
| 300 | — | 21.88s | — | — | 124.74 MB | 3 组 |
| 400 | — | 27.77s | — | — | 167.30 MB | 4 组 |
| 500 | — | 34.69s | — | — | 210.25 MB | 5 组 |
| 600 | — | 41.96s | — | — | 253.67 MB | 6 组 |
| 1100 | — | 80.43s | — | — | 468.19 MB | 10 组 |
| 1200 | — | 89.87s | — | — | 511.30 MB | 11 组 |
| 1300 | — | 超时（>300s） | — | — | — | — |

耗时已变成按页数直线增长，每页约 70~75ms（倍率 1.5）。**极限从 200 页提高到了 1200 页（89.87s / 511MB）**，1300 页在 300 秒超时。

把单组上限压到 32 页再测 1600 页仍然超时，说明 1300 页附近的瓶颈不是单张画布，而是整份 PDF 的 JPEG 累积占用内存（1200 页已有 536MB 字节、运行时内存更高）。若要继续往上推，需要把每页图像逐页写出，而不是全部攒在 `jsPDF` 里最后 `output('blob')`。

## 七、逐页写出与 Worker：原理与实测

### 原理

PDF 文件是一串带编号的对象，加上末尾的交叉引用表（`xref`）。读 PDF 的软件靠 `xref` 找到每个对象在文件里的字节位置。光栅 PDF 里每页就是一张 JPEG 图，JPEG 本身已经是压缩好的字节，PDF 用 `/Filter /DCTDecode` 原样装进去即可，不需要再压缩，也不需要转成字符串。

所以可以边生成边写：

1. 每截完一页，把页面对象、内容流对象和这张 JPEG 的原始字节直接追加到输出流。
2. 内存里只留「对象号 → 字节偏移」的小表，每页约 100 字节；图片字节写完就扔掉。
3. 所有对象写完后，再补写页列表对象（2 号）、`xref` 表和 `trailer`，因为这几样需要用到全部对象的偏移。

浏览器端不能边生成边写磁盘或边下载，所以无论在哪写字节，最后都要拼成一个完整 `Blob` 再交给下载。逐页写出的好处是每页 JPEG 写完就能丢掉，不用把 `jsPDF` 的对象树和全部图片一直攒在内存里；浏览器不支持 Worker 时，同样的写字节逻辑也能直接在主线程跑。

### 原型与画面核对

`tools/stream-pdf.mjs` 的 `StreamPdfWriter` 是这个写法的参考实现，`tools/perf-stream-pdf.mjs` 用同一套 12 类元素模板、同一套分组截图（每组最多 117 页），只把「攒进 `jsPDF`」换成「按页写出」。两种接收方式：

- `parts`：浏览器内把字节分片攒成数组，最后合成 `Blob` 再保存；
- `disk`：压测脚本专用，每页 JPEG 经回调交给 Node 追加到磁盘文件，不用于产品代码。

10 页模板的逐页写出版和当前分组版逐页解出内嵌 JPEG 比像素：平均差 0.0000、最大差 0，体积 5388205 字节对 5391498 字节（少 3KB，是 `jsPDF` 自身对象的开销）；`parts` 与 `disk` 输出也完全一致。

### 实测（300 秒上限，PDF 存在 `perf-output/stream/`）

| 页数 | `jsPDF` 攒批（现状） | 逐页写出 `parts`：耗时 / 体积 / 浏览器堆 | 逐页写出 `disk`：耗时 / 体积 / 浏览器堆 |
| --- | --- | --- | --- |
| 10 | 930ms / 5.14 MB | 921ms / 5.14 MB / 78 MB | 1092ms / 5.14 MB / 38 MB |
| 1200 | 89.87s / 511.30 MB | — | — |
| 1300 | 超时（>300s） | 94.09s / 581.14 MB / 2841 MB | 112.52s / 581.14 MB / 608 MB |
| 1600 | — | 116.37s / 716.39 MB / 3292 MB | — |
| 2000 | — | 145.61s / 896.78 MB / 4073 MB | 172.77s / 896.78 MB / 1017 MB |
| 2500 | — | 182.73s / 1123.27 MB / 1940 MB | — |

从结果能看出三点：

- **逐页写出解决的是内存和极限页数**：同样 1300 页，`jsPDF` 攒批超过 300 秒，逐页写出 94 秒出来；极限从 1200 页推到至少 2500 页（本次未再往上加压）。
- **逐页写出本身不提速**：每页约 70ms 都花在 `html2canvas` 截图上，写出 PDF 对象只占几秒。想再快得从截图本身下手。
- **`parts` 并非真正边写边扔**：浏览器下载需要完整的 `Blob`，所以 2000 页堆内存仍到约 4GB；`disk` 模式边写边扔，1300 页 608MB、2000 页 1017MB，代价是本次实验每页都要跨进程传一次 base64，多了约 18% 时间。这是压测脚本的 Node 落盘路径，产品代码不用。

### 正式接入 Worker

`renderPdf` 默认走 Worker，不再把 JPEG 攒进 `jsPDF`，也不生成多份 PDF 再合并：

- `packages/render-html/src/stream-pdf.ts`：逐页写 PDF 对象，写完一页就释放这份 JPEG；
- `packages/render-html/src/pdf-worker.ts`：在 Worker 里接收每页 JPEG（转移 buffer 所有权），顺序写出一份 PDF，末尾返回一个完整 `Blob`；
- `packages/render-html/src/pdf-assembler.ts`：选择 Worker、`jsPDF`（`sharedGroupImage` 实验选项）或主线程写字节；浏览器限制 blob Worker 时自动改在主线程写；
- `renderPdf` 新增 `worker` 选项，默认 `true`，传 `false` 可在主线程写字节。

主线程仍负责截图和 JPEG 编码，这部分进不了 Worker。实测 50/100/200 页，Worker 内逐页追加只占 17/30/46ms，含消息往返 30/70/105ms；耗时大头还是截图和 JPEG 编码。三种路径（Worker、主线程写字节、jsPDF）的页数、体积和抽样页画面一致，其中 Worker 与主线程写字节的抽样页像素差为 0。压测脚本见 `tools/perf-worker-pdf.mjs`，画面核对见 `tools/pdf-worker-check.mjs`。

## 八、慢在哪里

### 光栅 PDF 原来的主因：每页都克隆整份文档（已改）

原来 `packages/render-html/src/pdf.ts` 把所有页一次放进离屏容器，然后逐页调用 `html2canvas(el)`。html2canvas 每次都会执行 `document.documentElement.cloneNode(true)`，也就是把容器里**所有还没清掉的页**全部复制一遍。处理到第 N 页时，克隆量正比于剩余页数，所以总时间按页数平方涨：10 页 267ms/页，200 页 1165ms/页。改成分组截图后，每次只克隆当前组，耗时变成直线。

分组之后剩下的主要开销：

- `normalizeImageFitForRasterPdf`（`pdf.ts:182`）遍历所有页里的每张 `img`，逐个建 canvas、转成 PNG 再改 `src` 等解码。本模板每页两张图、12 类固定元素每页重复，200 页就是 400 次重画，实际上只有 2 张不同的图。
- `canvas.toDataURL('image/jpeg', quality)` 交给 `pdf.addImage`，`jsPDF` 开着 `compress: true`，最后 `pdf.output('blob')` 还要把所有页的图元拼一遍。1200 页光栅 PDF 达到 511MB，是 1300 页超时的直接原因。

### 布局阶段

`packages/core/src/layout.ts` 的布局耗时基本与页数成正比（10 页约 172ms，含 120ms 异步图片等待）。其中 HTML 字符串拼接会先攒出一份很大的字符串，再交给 PDF 函数放进 DOM，内存峰值较高。

## 九、优化建议

已完成（本次）：

1. **分组截图**（`pdf.ts`）：按画布单边和面积上限动态分组，一次截图多页，只让当前组留在文档里。100 页从 66.15s 降到 6.99s，极限从 200 页提到 1200 页。

2. **逐页写 PDF 并放进 Worker**（`stream-pdf.ts`、`pdf-worker.ts`、`pdf-assembler.ts`）：每页 JPEG 交给 Worker 写进一份 PDF，写完就丢掉这份图；浏览器端最终仍返回一个完整 `Blob`。原型实测 1300 页从超时降到 94s，2500 页 183s（见第七节）。

仍可继续做：

3. **给图片预渲染加缓存**。`normalizeImageFitForRasterPdf` 按「图片地址 + object-fit + object-position + 盒子像素尺寸」缓存 `dataURL`，命中后直接替换 `src`。本模板 200 页能从 400 次画布重画降到 2 次。

4. **减少一次性大字符串**。把 `renderHTML` 的数组拼接结果与 PDF 的 DOM 装载改成按页处理，压低大文档的内存峰值。

## 十、备查文件与复现

- 优化前 PDF 共 9 份在 `perf-output/`，分组版 17 份在 `perf-output/batch/`，逐页写出版 8 份在 `perf-output/stream/`，全部验证过 `%PDF-` 文件头与 `%%EOF` 结尾；抽查页数：`raster-10p` 10 页、`raster-200p` 200 页、`batch/raster-600p` 600 页、`batch/raster-1200p` 1200 页、`stream/stream-parts-1300p` 1300 页、`stream/stream-parts-1600p` 1600 页、`stream/stream-parts-2000p` 2000 页、`stream/stream-parts-2500p` 2500 页。
- 测试脚本：`tools/_perf.mjs`、`tools/_perf.html`、`tools/_perf-batch-check.mjs`（临时脚本，不入库）；逐页写出参考实现与实测脚本 `tools/stream-pdf.mjs`、`tools/perf-stream-pdf.mjs`（保留入库）。
- 原始记录：`.tmp/perf/sweep-raster.json`（优化前）、`.tmp/perf/sweep-raster-batched.json`、`.tmp/perf/probe-raster.json`（分组版）、`.tmp/perf/probe-stream-parts.json`、`.tmp/perf/probe-stream-disk.json`（逐页写出版）。
- 复现命令（需先 `npm run dev -- --host 127.0.0.1 --port 5188`）：

```bash
node tools/_perf.mjs --mode=sweep --kind=raster --timeout=300000 --max=600
node tools/_perf.mjs --mode=sweep --kind=raster --out-dir=perf-output/batch --tag=batched --timeout=300000 --max=600
node tools/_perf.mjs --mode=probe --kind=raster --pages-list=1200,1300,1400,1500 --timeout=300000 --out-dir=perf-output/batch
node tools/perf-stream-pdf.mjs --sink=parts --pages-list=1300,1600,2000,2500 --timeout=300000
node tools/perf-stream-pdf.mjs --sink=disk --pages-list=1300,2000 --timeout=300000
```
