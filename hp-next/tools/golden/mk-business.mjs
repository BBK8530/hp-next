/**
 * 生成「业务形态」模拟模板。
 *
 * ## 为什么要有这个脚本
 *
 * 真实业务模板在内网导不出来，所以 S1（真实模板收集）没法按原计划做。但「模拟」不等于
 * 「凭空编几个模板」—— 那样只能验证我们已经想到的东西。这里每一份模板的两个来源都是
 * **可查的证据**：
 *
 * 1. **旧引擎 CHANGELOG 里的真实故障**（1756 行，全是真实用户报的 bug）。每份模板都对着
 *    至少一条历史故障设计，例如：
 *    - 「多表头列合并后，设计和预览的列宽不一致」（#166）
 *    - 「table【多行表头合并】导致“数据错位”及“底部聚合函数”问题」
 *    - 「表格“自动补全”导致底部元素重叠」
 *    - 「当表格某一行数据超出最大分页高度时，无限循环卡死」
 *    - 「空白表格 卡死」「多面板下批量打印出现页码错误」
 *    - 「表格脚设置最后显示，前面分页的页脚位置占位空白」
 * 2. **属性覆盖率缺口**：8 个官方 demo 只用到 config 里 119 个 option 中的 69 个。
 *    剩下 50 个里有约 30 个是渲染相关、却**一个样本都没在旧引擎上对过**的
 *    （`run: node tools/golden/_coverage.mjs` 可复现）。特别是：
 *    `columns` 的**多行表头（colspan/rowspan）在 17 份样本里出现 0 次**、
 *    `maxRows` / `autoCompletion` / `tableSummary*` 五个子属性 / 三态页脚 /
 *    `gridColumnsDirection` / `leftOffset` 全部 0 次。
 *
 * ## 边界（必须写在前面）
 *
 * 这些模板**不能替代真实模板**。它们能证明的是「旧引擎在某种结构下的行为，新引擎是否一致」，
 * 不能证明「客户那份模板能渲」。真实模板里才会出现的脏数据（字段名与列定义不一致、
 * 早期版本遗留的死属性、手工改过的 JSON）这里造不出来。
 *
 * 用法：
 *   node tools/golden/mk-business.mjs        # 重新生成（幂等）
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, 'fixtures/templates');

const PT_PER_MM = 2.8346;
const mm = (v) => Math.round(v * PT_PER_MM * 100) / 100;
/** 纸型：width/height 用 mm（旧引擎约定），偏移用 pt */
const PAPER = {
  A4: { width: 210, height: 296.6 },
  A5: { width: 148, height: 210 },
  label: { width: 100, height: 150 },
};

/** 固定种子，保证每次生成完全一致（否则 golden 基线会漂） */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------- 元素构造 ----------
const el = (type, options, title) => ({
  options,
  printElementType: title ? { type, title } : { type },
});

const txt = (o) => el('text', o, '自定义文本');
const fld = (o) => el('text', o, '文本');
const long = (o) => el('longText', o, '长文本');
const tbl = (o, typeExtra = {}) => el('table', o, '表格');
const hline = (left, top, width, height = 6) => el('hline', { left, top, width, height });
const vline = (left, top, height, width = 6) => el('vline', { left, top, width, height });
const img = (o) => el('image', o, '图片');
const bar = (o) => el('barcode', o, '条形码');
const qr = (o) => el('qrcode', o, '二维码');

/** 一列。`width` 是 pt，脚本最后会按容器宽度等比缩放 */
const col = (title, field, width, extra = {}) => ({
  title,
  field,
  width,
  checked: true,
  columnId: field || title,
  fixed: false,
  rowspan: 1,
  colspan: 1,
  align: 'center',
  tableColumnHeight: '30',
  tableTextType: 'text',
  tableBarcodeMode: 'CODE128A',
  tableQRCodeLevel: 0,
  tableSummaryTitle: true,
  tableSummary: '',
  ...extra,
});

/** 把某一行表头的宽度缩放到 `total`（多行表头时各行独立缩放到同一总宽） */
function fit(rows, total) {
  return rows.map((row) => {
    const sum = row.reduce((s, c) => s + c.width, 0);
    if (!sum) return row;
    return row.map((c) => ({ ...c, width: (c.width / sum) * total }));
  });
}

// ---------- 1. 销售送货单 ----------
/**
 * 依据：
 * - CHANGELOG「多表头列合并后，设计和预览的列宽不一致」(#166)
 * - CHANGELOG「table【多行表头合并】导致“数据错位”及“底部聚合函数”问题」
 * - CHANGELOG「表格脚设置最后显示，前面分页的页脚位置占位空白」
 * - CHANGELOG「底部聚合合并列数参数」
 * - 覆盖 0 次属性：`columns` 二维表头、`colspan`/`rowspan`、`tableSummary*` 五个、
 *   `tableFooterRepeat:'last'`、`upperCase`（金额大写）
 */
function deliveryNote() {
  const r = rng(20261208);
  const goods = ['精密轴承 6205-2RS', '伺服电机 750W', '同步带 HTD-5M', '导轨滑块 HGH20', '联轴器 D40'];
  const specs = ['内径25 外径52', '220V 带刹车', '周长1500 宽15', '行程1200', '孔径12-20'];
  const units = ['套', '台', '条', '个', '件'];
  const items = Array.from({ length: 26 }, (_, i) => {
    const qty = 2 + Math.floor(r() * 40);
    const price = Math.round((18 + r() * 900) * 100) / 100;
    return {
      no: i + 1,
      name: goods[i % 5],
      spec: specs[i % 5],
      unit: units[i % 5],
      qty,
      price,
      amount: Math.round(qty * price * 100) / 100,
      remark: i % 7 === 3 ? '急需，随车发' : '',
    };
  });
  const total = Math.round(items.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  const W = 555;

  const columns = fit(
    [
      [col('商品信息', '', 240, { colspan: 3 }), col('数量', 'qty', 70, { rowspan: 2 }), col('单价', 'price', 80, { rowspan: 2 }), col('金额', 'amount', 95, { rowspan: 2, tableSummary: 'sum', tableSummaryNumFormat: '2', tableSummaryAlign: 'right', tableSummaryColspan: 3 }), col('备注', '', 70, { rowspan: 2, align: 'left' })],
      [col('商品名称', 'name', 120, { align: 'left' }), col('规格型号', 'spec', 70), col('单位', 'unit', 50)],
    ],
    W,
  );

  return {
    id: 'biz-delivery-note',
    name: '业务模拟 · 销售送货单',
    desc: '多行表头（colspan + rowspan）+ 金额汇总 + 表尾仅末页 + 金额大写；26 行跨 2 页',
    extendCss: '',
    json: {
      panels: [
        {
          index: 0,
          name: 1,
          ...PAPER.A4,
          paperHeader: 30,
          paperFooter: 790,
          paperNumberFormat: '第 ${paperNo} 页 / 共 ${paperCount} 页',
          printElements: [
            txt({ left: 20, top: 34, width: 320, height: 22, title: '杭州云枢智能科技有限公司', fontSize: 15, fontWeight: '700', textAlign: 'left' }),
            txt({ left: 350, top: 32, width: 225, height: 26, title: '销售送货单', fontSize: 17, fontWeight: '700', textAlign: 'right' }),
            txt({ left: 350, top: 58, width: 225, height: 14, title: 'DELIVERY NOTE', fontSize: 8, textAlign: 'right', color: '#666666' }),
            hline(20, 78, 555, 8),
            long({ left: 20, top: 84, width: 330, height: 54, field: 'customer', fontSize: 9 }),
            fld({ left: 360, top: 84, width: 215, height: 18, field: 'noteNo', fontSize: 9, textAlign: 'left' }),
            fld({ left: 360, top: 102, width: 215, height: 18, field: 'date', fontSize: 9, textAlign: 'left' }),
            fld({ left: 360, top: 120, width: 215, height: 18, field: 'maker', fontSize: 9, textAlign: 'left' }),
            tbl({
              left: 20,
              top: 146,
              width: W,
              height: 372,
              field: 'items',
              columns,
              tableHeaderRepeat: 'true',
              tableFooterRepeat: 'last',
              tableHeaderRowHeight: 22,
              tableBodyRowHeight: 21,
              tableHeaderBackground: '#eeeeee',
            }),
            fld({ left: 20, top: 530, width: 400, height: 18, field: 'total', fontSize: 9, textAlign: 'left', upperCase: '5' }),
            txt({ left: 430, top: 530, width: 145, height: 18, title: '（金额人民币大写）', fontSize: 8, textAlign: 'right', color: '#666666' }),
            long({ left: 20, top: 556, width: 555, height: 34, field: 'remark', fontSize: 8 }),
            hline(20, 700, 150, 4),
            hline(215, 700, 150, 4),
            hline(410, 700, 150, 4),
            txt({ left: 20, top: 706, width: 150, height: 16, title: '制单', fontSize: 9, textAlign: 'center' }),
            txt({ left: 215, top: 706, width: 150, height: 16, title: '审核', fontSize: 9, textAlign: 'center' }),
            txt({ left: 410, top: 706, width: 150, height: 16, title: '收货人签字', fontSize: 9, textAlign: 'center' }),
          ],
        },
      ],
    },
    printData: {
      noteNo: '交货单编号：DN20261208-0037',
      date: '交货日期：2026-12-08',
      maker: '制单人：王海涛',
      customer: '客户：宁波华晟精密机械有限公司\n联系人：李经理    电话：0574-8812-3344\n地址：浙江省宁波市北仑区港城大道 588 号',
      items,
      total,
      remark:
        '说明：1) 货物到达后请于 3 个工作日内验收，逾期视为验收合格；2) 如有质量问题请保留原包装并及时联系我司售后；3) 本单据一式两联，白联留存、红联随货。',
    },
  };
}

// ---------- 2. 工资条 ----------
/**
 * 依据：
 * - CHANGELOG「表格设置"每页最大行数"功能」
 * - CHANGELOG「表格"自动补全"导致底部元素重叠」
 * - CHANGELOG「table 设置表体行高 自动填充 bug」
 * - 覆盖 0 次属性：`maxRows`、`autoCompletion`、`lHeight`、`tableSummary`（count/sum 混用）
 */
function payslip() {
  const r = rng(8811);
  const names = ['张伟', '王芳', '李娜', '刘洋', '陈静', '杨帆', '赵磊', '黄敏', '周涛', '吴倩', '徐强', '孙丽'];
  const depts = ['生产部', '质检部', '仓储部', '销售部'];
  const rows = Array.from({ length: 45 }, (_, i) => {
    const base = 4800 + Math.floor(r() * 5200);
    const bonus = Math.floor(r() * 2600);
    const deduct = Math.floor(r() * 900);
    return {
      seq: i + 1,
      empNo: `E${String(1001 + i)}`,
      name: names[i % 12],
      dept: depts[i % 4],
      base,
      bonus,
      deduct,
      net: base + bonus - deduct,
    };
  });
  const W = 555;

  const columns = fit(
    [
      [
        col('序号', '', 40, { tableTextType: 'sequence' }),
        col('工号', 'empNo', 70),
        col('姓名', 'name', 70),
        col('部门', 'dept', 80),
        col('基本工资', 'base', 90, { tableSummary: 'sum', tableSummaryNumFormat: '2' }),
        col('绩效奖金', 'bonus', 90, { tableSummary: 'sum', tableSummaryNumFormat: '2' }),
        col('代扣款项', 'deduct', 90, { tableSummary: 'sum', tableSummaryNumFormat: '2' }),
        col('实发工资', 'net', 95, { tableSummary: 'sum', tableSummaryNumFormat: '2' }),
      ],
    ],
    W,
  );

  return {
    id: 'biz-payslip',
    name: '业务模拟 · 工资条',
    desc: '每页最多 12 行（maxRows）+ 末页补空行撑满（autoCompletion）+ 全列汇总；45 人跨 4 页',
    extendCss: '',
    json: {
      panels: [
        {
          index: 0,
          name: 1,
          ...PAPER.A4,
          paperHeader: 28,
          paperFooter: 800,
          printElements: [
            txt({ left: 20, top: 32, width: 555, height: 24, title: '2026 年 11 月 员工工资明细表', fontSize: 15, fontWeight: '700', textAlign: 'center' }),
            txt({ left: 20, top: 60, width: 555, height: 14, title: '编制单位：杭州云枢智能科技有限公司    币种：人民币（元）', fontSize: 8, textAlign: 'center', color: '#555555' }),
            tbl({
              left: 20,
              top: 82,
              width: W,
              height: 620,
              field: 'rows',
              columns,
              tableHeaderRepeat: 'true',
              tableFooterRepeat: 'last',
              tableHeaderRowHeight: 22,
              tableBodyRowHeight: 20,
              maxRows: 12,
              autoCompletion: true,
              lHeight: 560,
            }),
            long({ left: 20, top: 730, width: 555, height: 40, field: 'note', fontSize: 8 }),
          ],
        },
      ],
    },
    printData: {
      rows,
      note: '注：1) 本表为税前工资，个人所得税由公司代扣代缴；2) 绩效奖金按 11 月考核结果核发，如有异议请于 12 月 15 日前向人力资源部提出；3) 工资发放日为每月 15 日，遇节假日顺延。',
    },
  };
}

// ---------- 3. 质检报告 ----------
/**
 * 依据：
 * - CHANGELOG「页眉/页脚过近，表格分页卡死情况(无法正常分页计算)」
 * - CHANGELOG「表格字段为图片，单元格高度无效修复」
 * - 覆盖 0 次属性：`firstPaperFooter` / `oddPaperFooter` / `evenPaperFooter`（三态页脚）、
 *   `rowStyler`、`tableHeaderFontSize` / `tableHeaderFontWeight`、`lHeight`(longText)、
 *   `leftSpaceRemoved`
 */
function inspection() {
  const r = rng(4477);
  const items = ['外径尺寸', '内径尺寸', '壁厚', '表面粗糙度', '硬度 HRC', '同轴度', '圆度', '平行度'];
  const rows = Array.from({ length: 28 }, (_, i) => ({
    seq: i + 1,
    item: items[i % 8],
    std: (0.02 + (i % 5) * 0.01).toFixed(3),
    actual: (0.021 + r() * 0.03).toFixed(3),
    tool: ['三坐标', '千分尺', '粗糙度仪', '洛氏硬度计'][i % 4],
    ok: r() > 0.12 ? '合格' : '不合格',
  }));
  const W = 555;

  // 1×1 透明 PNG —— 两边都渲染同一张图，避免「无 src 占位符」这个已知差异盖住别的信号
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  return {
    id: 'biz-inspection',
    name: '业务模拟 · 质检报告',
    desc: '长文本跨页 + 三态页脚（首页/奇数页/偶数页）+ 表格 rowStyler 斑马纹 + 表头字号覆盖',
    extendCss: '.qa-sign{font-style:italic}',
    json: {
      panels: [
        {
          index: 0,
          name: 1,
          ...PAPER.A4,
          paperHeader: 26,
          // 三态页脚：首页留高（要有结论栏）、奇数页 795、偶数页 785、兜底 800
          firstPaperFooter: 780,
          oddPaperFooter: 795,
          evenPaperFooter: 785,
          paperFooter: 800,
          printElements: [
            txt({ left: 20, top: 30, width: 360, height: 24, title: '产品质量检验报告', fontSize: 16, fontWeight: '700', textAlign: 'left' }),
            img({ left: 500, top: 28, width: 75, height: 28, src: png, fit: 'contain' }),
            hline(20, 60, 555, 6),
            fld({ left: 20, top: 66, width: 275, height: 16, field: 'head1', fontSize: 9, textAlign: 'left' }),
            fld({ left: 300, top: 66, width: 275, height: 16, field: 'head2', fontSize: 9, textAlign: 'left' }),
            fld({ left: 20, top: 84, width: 275, height: 16, field: 'head3', fontSize: 9, textAlign: 'left' }),
            fld({ left: 300, top: 84, width: 275, height: 16, field: 'head4', fontSize: 9, textAlign: 'left' }),
            long({
              left: 20,
              top: 108,
              width: 555,
              height: 150,
              field: 'body',
              fontSize: 9,
              lHeight: 120,
              leftSpaceRemoved: false,
            }),
            tbl({
              left: 20,
              top: 268,
              width: W,
              height: 320,
              field: 'rows',
              columns: fit(
                [
                  [
                    col('序号', '', 40, { tableTextType: 'sequence' }),
                    col('检验项目', 'item', 120, { align: 'left' }),
                    col('标准值', 'std', 85),
                    col('实测值', 'actual', 85),
                    col('检具', 'tool', 105),
                    col('判定', 'ok', 120),
                  ],
                ],
                W,
              ),
              tableHeaderRepeat: 'true',
              tableFooterRepeat: 'no',
              tableHeaderRowHeight: 24,
              tableBodyRowHeight: 20,
              tableHeaderFontSize: 10,
              tableHeaderFontWeight: '700',
              /**
               * 第二个参数是 **options**（旧引擎 `rowStyler(e, n)`，n 是表格 options），
               * 不是行下标。这里按数据判定（真实模板就是这么写的），顺便验证这条签名。
               */
              rowStyler:
                'function(row, options){ if (row.ok === "不合格") { return { color: "#c0392b" } } return {} }',
            }),
            long({ left: 20, top: 600, width: 555, height: 120, field: 'conclusion', fontSize: 9 }),
            txt({ left: 20, top: 730, width: 250, height: 16, title: '检验员：____________', fontSize: 9, textAlign: 'left' }),
            txt({ left: 305, top: 730, width: 270, height: 16, title: '审核：____________', fontSize: 9, textAlign: 'left' }),
          ],
        },
      ],
    },
    printData: {
      head1: '受检单位：宁波华晟精密机械有限公司',
      head2: '报告编号：QA-2026-1208-014',
      head3: '产品名称：精密轴承组件',
      head4: '检验日期：2026-12-08',
      body:
        '一、检验依据\n' +
        '   本次检验依据 GB/T 307.1-2017《滚动轴承 向心轴承 公差》、GB/T 2828.1-2012《计数抽样检验程序 第 1 部分》以及双方技术协议 HS-2025-031 执行。抽样方案采用一般检验水平 Ⅱ、正常检验一次抽样，接收质量限 AQL=0.65。\n' +
        '二、抽样情况\n' +
        '   本批共 2400 套，按抽样方案抽取样本 80 套。样本均取自同一生产批号 20261128-A，包装完好，标识清晰，未发现运输损伤。\n' +
        '三、检验项目与方法\n' +
        '   尺寸类项目使用三坐标测量机（型号 Global S 12.30.10）检测，环境温度 20±1℃，湿度 45%RH；表面粗糙度使用便携式粗糙度仪测量，取样长度 0.8mm；硬度使用洛氏硬度计检测，每件测三点取平均值。\n' +
        '四、检验结果\n' +
        '   详见下方明细表。共 28 个检验项次，其中合格 24 项次，不合格 4 项次，不合格项集中在表面粗糙度与圆度两项，具体数值见明细。\n' +
        '五、结论\n' +
        '   该批产品判定为**不合格**，建议整批返修后重新提交检验。不合格项已书面通知生产部门，返修完成后需重新抽样。',
      rows,
      conclusion:
        '处理意见：\n' +
        '   1) 表面粗糙度超标项（Ra 0.42μm，标准 ≤0.32μm）建议增加一道精磨工序，磨削参数调整为砂轮线速度 32m/s、进给量 0.005mm/r；\n' +
        '   2) 圆度超标项建议复检夹具同轴度，排查是否为装夹变形导致；\n' +
        '   3) 返修后按加严检验一次抽样方案重新提交，AQL 调整为 0.40。',
    },
  };
}

// ---------- 4. 快递面单（双联） ----------
/**
 * 依据：
 * - CHANGELOG「多面板下批量打印出现页码错误」
 * - CHANGELOG「表格列 条形码/二维码值显示设置」「表格字段为图片，单元格高度无效」
 * - 覆盖 0 次属性：`paperNumberContinue`（默认续排，这里显式打开）、
 *   列级 `tableTextType:'barcode'` + `tableColumnHeight` + `showCodeTitle`、
 *   `barTextMode`、`barAutoWidth`、`watermarkOptions`
 */
function waybill() {
  const rows = [
    { name: '轴承 6205', qty: 4, code: 'B6205' },
    { name: '伺服电机', qty: 1, code: 'M750W' },
    { name: '同步带', qty: 2, code: 'H1500' },
    { name: '导轨滑块', qty: 6, code: 'G20' },
    { name: '联轴器', qty: 2, code: 'D40' },
    { name: '安装支架', qty: 8, code: 'BR-8' },
  ];
  const W = 240;

  const one = (index) => ({
    index,
    name: index + 1,
    ...PAPER.label,
    paperHeader: 14,
    paperFooter: 412,
    paperNumberDisabled: true,
    printElements: [
      txt({ left: 12, top: 16, width: 200, height: 16, title: index === 0 ? '寄件联 · 存根' : '收件联 · 随货', fontSize: 8, textAlign: 'left', color: '#777777' }),
      bar({
        left: 12,
        top: 34,
        width: 260,
        height: 46,
        field: 'waybillNo',
        barTextMode: 'svg',
        barAutoWidth: 'true',
        barWidth: 2,
        textAlign: 'center',
      }),
      qr({ left: 220, top: 86, width: 52, height: 52, field: 'waybillNo', qrCodeLevel: 2 }),
      long({ left: 12, top: 88, width: 200, height: 50, field: 'addr', fontSize: 8 }),
      tbl({
        left: 12,
        top: 146,
        width: W,
        height: 150,
        field: 'items',
        columns: fit(
          [
            [
              col('品名', 'name', 110, { align: 'left' }),
              col('数量', 'qty', 45),
              col('条码', 'code', 85, {
                tableTextType: 'barcode',
                tableBarcodeMode: 'CODE128A',
                tableColumnHeight: 40,
                showCodeTitle: true,
              }),
            ],
          ],
          W,
        ),
        tableHeaderRepeat: 'true',
        tableFooterRepeat: 'no',
        tableHeaderRowHeight: 18,
        tableBodyRowHeight: 44,
      }),
      long({ left: 12, top: 306, width: 260, height: 34, field: 'note', fontSize: 7 }),
      hline(12, 348, 260, 4),
      txt({ left: 12, top: 354, width: 260, height: 14, title: '签收人：________________  签收时间：__________', fontSize: 8, textAlign: 'left' }),
      txt({ left: 12, top: 376, width: 260, height: 14, title: '客服电话 400-820-1234  |  运单查询 www.example.com', fontSize: 7, textAlign: 'center', color: '#666666' }),
    ],
  });

  return {
    id: 'biz-waybill',
    name: '业务模拟 · 快递面单（双联）',
    desc: '两个 100×150mm 面板 + 条码元素 + 二维码 + 表格条码列（showCodeTitle）+ 水印；显式 paperNumberContinue',
    extendCss: '',
    json: {
      panels: [
        {
          ...one(0),
          paperNumberLeft: 200,
          paperNumberTop: 400,
          paperNumberContinue: true,
          watermarkOptions: {
            content: '内部资料 请勿外传',
            fillStyle: 'rgba(200, 60, 60, 0.18)',
            fontSize: '12px',
            rotate: 28,
            width: 150,
            height: 110,
            timestamp: false,
          },
        },
        { ...one(1), paperNumberLeft: 200, paperNumberTop: 400, paperNumberContinue: true },
      ],
    },
    printData: {
      waybillNo: 'SF7712345678901',
      addr: '收件人：李经理  0574-8812-3344\n地址：浙江省宁波市北仑区港城大道 588 号 3 号厂房\n寄件人：王海涛  138-0000-1234',
      items: rows,
      note: '易碎品，请轻放；本单为多联单据，签收后请保留存根联 30 天。',
    },
  };
}

// ---------- 5. 生产工单（多面板混排） ----------
/**
 * 依据：
 * - CHANGELOG「多表格 并排问题」「分页后辅助元素错位问题」
 * - CHANGELOG「页脚线/页眉线时相互超过时 进行偏移处理」
 * - 覆盖 0 次属性：`transform`（旋转文字）、多面板不同纸型（A4 主单 + A5 流转卡）
 *
 * 注意：**不写 `leftOffset` / `topOffset`**。查旧引擎源码，这两个是 `print(e)` 时传的
 * 选项（`e.leftOffset && paper.setLeftOffset(...)`），`getHtml` 根本不用；模板 JSON 里
 * 存它们没有任何引擎会读。我们的实现读了面板字段，属于「多做了一步」，
 * 已记进 COMPAT.md —— 拿它当样本只会测出一个不存在的差异（实测 Δx=4 Δy=3）。
 */
function workOrder() {
  const r = rng(9090);
  const steps = ['下料', '粗车', '精车', '铣槽', '热处理', '磨削', '清洗', '终检'];
  const rows = steps.map((s, i) => ({
    seq: i + 1,
    step: s,
    machine: ['CNC-01', 'CNC-03', 'CNC-05', 'MC-02', 'HT-01', 'GR-04', 'WS-01', 'QC-01'][i],
    hours: (0.5 + r() * 3).toFixed(1),
    operator: ['张伟', '王芳', '李娜', '刘洋', '陈静', '杨帆', '赵磊', '黄敏'][i],
    status: i < 5 ? '已完成' : '待开始',
  }));
  const W = 468;
  const W5 = 380;

  const columns = fit(
    [
      [
        col('工序号', '', 45, { tableTextType: 'sequence' }),
        col('工序名称', 'step', 100, { align: 'left' }),
        col('设备', 'machine', 90),
        col('工时(h)', 'hours', 80),
        col('操作者', 'operator', 80),
        col('状态', 'status', 90),
      ],
    ],
    W,
  );

  return {
    id: 'biz-work-order',
    name: '业务模拟 · 生产工单（A4 + A5 混排）',
    desc: 'A4 主单 + A5 流转卡两个面板 + 旋转 90° 的侧栏文字 + rect 外框；两个面板共用同一份数据',
    extendCss: '',
    json: {
      panels: [
        {
          index: 0,
          name: 1,
          ...PAPER.A4,
          paperHeader: 28,
          paperFooter: 796,
          printElements: [
            txt({ left: 20, top: 32, width: 400, height: 24, title: '生产工单', fontSize: 16, fontWeight: '700', textAlign: 'left' }),
            txt({ left: 20, top: 60, width: 400, height: 16, field: 'orderNo', fontSize: 9, textAlign: 'left' }),
            txt({ left: 430, top: 32, width: 130, height: 44, title: '受控文件\n禁止复印', fontSize: 8, textAlign: 'center', color: '#c0392b', transform: 0 }),
            txt({ left: 20, top: 78, width: 555, height: 16, field: 'product', fontSize: 9, textAlign: 'left' }),
            hline(20, 100, 555, 6),
            tbl({
              left: 20,
              top: 108,
              width: W,
              height: 260,
              field: 'steps',
              columns,
              tableHeaderRepeat: 'true',
              tableFooterRepeat: 'last',
              tableHeaderRowHeight: 20,
              tableBodyRowHeight: 20,
            }),
            // 侧栏：旋转 90° 的提示文字（旧引擎只写 transform，不改布局盒）
            txt({ left: 500, top: 380, width: 90, height: 20, title: '首件必检', fontSize: 11, fontWeight: '700', textAlign: 'center', transform: 90 }),
            long({ left: 20, top: 380, width: 460, height: 90, field: 'note', fontSize: 8 }),
            rect({ left: 20, top: 486, width: 555, height: 70 }),
            txt({ left: 30, top: 492, width: 535, height: 16, title: '工艺要求', fontSize: 9, fontWeight: '700', textAlign: 'left' }),
            long({ left: 30, top: 510, width: 535, height: 40, field: 'tech', fontSize: 8 }),
          ],
        },
        {
          index: 1,
          name: 2,
          ...PAPER.A5,
          paperHeader: 24,
          paperFooter: 566,
          printElements: [
            txt({ left: 16, top: 28, width: 380, height: 20, title: '流转卡', fontSize: 13, fontWeight: '700', textAlign: 'center' }),
            txt({ left: 16, top: 52, width: 380, height: 14, field: 'orderNo', fontSize: 8, textAlign: 'left' }),
            tbl({
              left: 16,
              top: 70,
              width: W5,
              height: 300,
              field: 'steps',
              columns: fit(
                [
                  [
                    col('工序', 'step', 120, { align: 'left' }),
                    col('设备', 'machine', 90),
                    col('操作者', 'operator', 85),
                    col('状态', 'status', 85),
                  ],
                ],
                W5,
              ),
              tableHeaderRepeat: 'true',
              tableFooterRepeat: 'no',
              tableHeaderRowHeight: 18,
              tableBodyRowHeight: 20,
            }),
            txt({ left: 16, top: 390, width: 380, height: 14, title: '每完成一道工序须由操作者签字并注明完成时间。', fontSize: 7, textAlign: 'left', color: '#666666' }),
          ],
        },
      ],
    },
    printData: {
      orderNo: '工单号：WO-2026-1208-002  计划开工：2026-12-09  交期：2026-12-20',
      product: '产品：精密轴承组件 6205-2RS    数量：1200 套    客户：宁波华晟精密机械有限公司',
      steps: rows,
      note: '注意事项：\n1) 首件加工完成后必须送检，检验合格方可批量生产；\n2) 每两小时记录一次设备参数，异常立即停机上报；\n3) 工序间转运使用专用周转箱，禁止混批。',
      tech:
        '1) 粗车留量 0.8mm，精车留量 0.2mm，磨削余量 0.05mm；2) 热处理硬度要求 HRC 58~62，回火两次；\n3) 磨削后表面粗糙度 Ra ≤ 0.32μm；4) 同轴度 ≤ 0.015mm，圆度 ≤ 0.008mm。',
    },
  };
}

/** rect 元素：本工单里的「工艺要求」外框 */
function rect(o) {
  return el('rect', { ...o, borderStyle: 'solid', borderWidth: 0.75, borderColor: '#999999' }, '矩形');
}

// ---------- 6. 空表 / 脏数据边界 ----------
/**
 * 依据：
 * - CHANGELOG「空白表格 卡死bug」
 * - CHANGELOG「当表格某一行数据超出最大分页高度时, 无限循环卡死问题」
 * - CHANGELOG「表格“自动补全”导致底部元素重叠」
 * - CHANGELOG「一行多组填充方式 [顺序填充 / 横排填充]」「多组之间 gutter」
 * - 覆盖 0 次属性：`gridColumnsDirection`、`gridColumnsFooterFormatter`、
 *   `tableSummaryText` / `tableSummaryAlign` / `tableSummaryColspan`
 *
 * 这一份**故意全是脏数据**：空数组、null、缺字段、纯文本混数字。真实模板拉出来的数据
 * 就长这样，而 8 个官方 demo 里全是格式完美的数据。
 */
function edgeDirty() {
  const W = 555;
  const dirty = [
    { code: 'A-001', name: '合格品', qty: 12, price: 8.5, note: '' },
    { code: 'A-002', name: '', qty: null, price: 0, note: '缺名称' },
    { code: 'A-003', name: '返修件', qty: '8', price: '12.00', note: '数字是字符串' },
    { code: null, name: '缺编码', qty: 3, note: '缺单价' },
    { code: 'A-005', name: '超长名称'.repeat(6), qty: 1, price: 999999.999, note: '超长文本测试换行与折行' },
    { code: 'A-006', name: '零值', qty: 0, price: 0, note: 0 },
    { code: 'A-007', name: '负值', qty: -2, price: -15.5, note: '负数' },
  ];

  const gridCols = () =>
    fit(
      [
        [
          col('编码', 'code', 90),
          col('名称', 'name', 110, { align: 'left' }),
          col('数量', 'qty', 60, { tableSummary: 'sum', tableSummaryNumFormat: '0', tableSummaryText: '小计：', tableSummaryAlign: 'right' }),
        ],
      ],
      555 / 3,
    );

  return {
    id: 'biz-edge-dirty',
    name: '业务模拟 · 空表与脏数据边界',
    desc: '0 行表格 + null/空串/负数/字符串数字混排 + 一行三组横排填充 + 多组脚函数 + 汇总列合并',
    extendCss: '',
    json: {
      panels: [
        {
          index: 0,
          name: 1,
          ...PAPER.A4,
          paperHeader: 26,
          paperFooter: 800,
          printElements: [
            txt({ left: 20, top: 30, width: 555, height: 22, title: '边界样本：空表 / 脏数据', fontSize: 14, fontWeight: '700', textAlign: 'center' }),

            // ① 空表：0 行 + 打开自动补全（旧引擎曾在「空白表格」上卡死）
            txt({ left: 20, top: 64, width: 555, height: 14, title: '① 空数据表格（0 行）+ autoCompletion', fontSize: 9, textAlign: 'left' }),
            tbl({
              left: 20,
              top: 82,
              width: W,
              height: 110,
              field: 'emptyRows',
              columns: fit(
                [
                  [
                    col('序号', '', 50, { tableTextType: 'sequence' }),
                    col('项目', 'item', 200, { align: 'left' }),
                    col('数量', 'qty', 100),
                    col('备注', 'note', 205, { align: 'left' }),
                  ],
                ],
                W,
              ),
              tableHeaderRepeat: 'true',
              autoCompletion: true,
              maxRows: 3,
              tableBodyRowHeight: 20,
            }),

            // ② 脏数据
            txt({ left: 20, top: 206, width: 555, height: 14, title: '② 脏数据：null / 空串 / 字符串数字 / 负数 / 超长文本', fontSize: 9, textAlign: 'left' }),
            tbl({
              left: 20,
              top: 224,
              width: W,
              height: 200,
              field: 'dirty',
              columns: fit(
                [
                  [
                    col('编码', 'code', 90),
                    col('名称', 'name', 150, { align: 'left' }),
                    col('数量', 'qty', 70, { tableSummary: 'sum', tableSummaryNumFormat: '2' }),
                    col('单价', 'price', 80, { tableSummary: 'sum', tableSummaryNumFormat: '2' }),
                    col('金额', 'amount', 90, {
                      tableSummary: 'sum',
                      tableSummaryNumFormat: '2',
                      tableSummaryText: '合计：',
                      tableSummaryColspan: 2,
                      tableSummaryAlign: 'right',
                    }),
                  ],
                ],
                W,
              ),
              tableHeaderRepeat: 'true',
              tableFooterRepeat: 'last',
              tableBodyRowHeight: 20,
              rowStyler: 'function(row){ if (row && row.qty === null) { return { color: "#c0392b" } } return {} }',
            }),

            // ③ 一行三组 + 横排填充
            txt({ left: 20, top: 434, width: 555, height: 14, title: '③ 一行三组（横排填充）+ 组间 gutter + 多组脚函数', fontSize: 9, textAlign: 'left' }),
            tbl({
              left: 20,
              top: 452,
              width: W,
              height: 180,
              field: 'dirty',
              columns: gridCols(),
              gridColumns: 3,
              gridColumnsGutter: 6,
              gridColumnsDirection: 'horizontal',
              gridColumnsFooterFormatter:
                'function(options, rows, printData, pageRows){ var total = 0; (pageRows || rows || []).forEach(function(r){ total += Number(r.qty) || 0 }); return "<div style=\\"text-align:center;font-size:8pt\\">本页合计 " + total + "</div>" }',
              tableHeaderRepeat: 'true',
              tableFooterRepeat: 'no',
              tableBodyRowHeight: 18,
            }),

            long({ left: 20, top: 650, width: 555, height: 60, field: 'explain', fontSize: 8 }),
          ],
        },
      ],
    },
    printData: {
      emptyRows: [],
      dirty,
      explain:
        '本样本不针对任何真实业务，只把「真实模板里一定会遇到、而官方 demo 一定不会出现」的输入集中放在一起：空数组、null、空字符串、数字写成字符串、负数、超长文本、0 值。检验标准是新旧引擎在这份输入上的输出是否一致 —— 一致就说明两边对脏数据的降级方式相同。',
    },
  };
}

// ---------- 落盘 ----------
const templates = [deliveryNote(), payslip(), inspection(), waybill(), workOrder(), edgeDirty()];

fs.mkdirSync(OUT, { recursive: true });
for (const t of templates) {
  const file = path.join(OUT, `${t.id}.json`);
  fs.writeFileSync(file, `${JSON.stringify(t, null, 1)}\n`, 'utf8');
  const panelCount = t.json.panels.length;
  const elCount = t.json.panels.reduce((s, p) => s + p.printElements.length, 0);
  console.log(`${path.basename(file).padEnd(26)} 面板 ${panelCount}  元素 ${String(elCount).padStart(3)}`);
}
console.log(`\n共 ${templates.length} 份，写入 ${path.relative(ROOT, OUT)}`);
