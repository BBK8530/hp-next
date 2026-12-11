/**
 * `upperCase` —— 数字转中文 / 大写 / 金额。
 *
 * 参照实现用 `nzh` 这个库，8 个档位分别对应它的一组调用参数。
 * 这属性名字叫 "upperCase" 但跟英文大小写毫无关系，实际是**中文财务数字转换**
 * （「十点八」「壹拾点捌」「人民币壹拾元捌角零分」），常用于金额栏。
 *
 * 参数组合照抄参照实现，别"优化"—— 用户模板里的效果就是靠这些组合区分的。
 */
// 只引中文语言包，省掉 hk 那份字典
import nzhcn from 'nzh/cn';

/**
 * @param type 0-7，空值 / 非法值原样返回
 * @param val  原始值
 */
export function applyUpperCase(type: unknown, val: unknown): unknown {
  if (type === undefined || type === null || type === '') return val;
  const t = String(type);
  if (!/^[0-7]$/.test(t)) return val;
  if (val === undefined || val === null) return val;
  const s = String(val);
  if (!s.trim()) return val;

  try {
    switch (t) {
      case '0':
        return nzhcn.encodeS(s);
      case '1':
        return nzhcn.encodeS(s, { tenMin: false });
      case '2':
        return nzhcn.encodeB(s, { tenMin: true });
      case '3':
        return nzhcn.encodeB(s);
      case '4':
        return nzhcn.toMoney(s, { tenMin: true });
      case '5':
        return nzhcn.toMoney(s);
      case '6':
        return nzhcn.toMoney(s, { complete: true });
      case '7':
        return nzhcn.toMoney(s, { complete: true, outSymbol: false });
      default:
        return val;
    }
  } catch {
    // 非数字文本（如 "ABC"）转不了，参照实现同样原样返回
    return val;
  }
}

/** 该值是否是有效档位，供 schema / 设计器判断 */
export function isUpperCaseMode(v: unknown): boolean {
  return v !== undefined && v !== null && /^[0-7]$/.test(String(v));
}
