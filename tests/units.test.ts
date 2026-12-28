import { describe, expect, it } from 'vitest';
import {
  cmToMm,
  cleanNumber,
  cmToPt,
  convertAngle,
  convertLength,
  convertLengthText,
  degToRad,
  formatLength,
  fromPt,
  inchToMm,
  inchToPt,
  isAngleUnit,
  isLengthUnit,
  mmToCm,
  mmToInch,
  mmToPt,
  mmToPx,
  parseLength,
  ptToCm,
  ptToInch,
  ptToMm,
  ptToPx,
  pxToMm,
  pxToPt,
  radToDeg,
  toPt,
  type LengthUnit,
} from '@hp/core';

const LENGTHS: LengthUnit[] = ['pt', 'mm', 'cm', 'in', 'px'];

describe('长度换算', () => {
  it('常见纸型与固定比值', () => {
    expect(mmToPt(25.4)).toBeCloseTo(72, 10);
    expect(ptToMm(72)).toBeCloseTo(25.4, 10);
    expect(mmToPt(210)).toBeCloseTo(595.275590551, 8);
    expect(pxToPt(96)).toBeCloseTo(72, 10);
    expect(ptToPx(72)).toBeCloseTo(96, 10);
    expect(cmToPt(1)).toBeCloseTo(28.3464566929, 8);
    expect(inchToPt(1)).toBeCloseTo(72, 10);
    expect(mmToCm(20)).toBeCloseTo(2, 10);
    expect(cmToMm(2)).toBeCloseTo(20, 10);
    expect(mmToInch(25.4)).toBeCloseTo(1, 10);
    expect(inchToMm(1)).toBeCloseTo(25.4, 10);
    expect(mmToPx(25.4)).toBeCloseTo(96, 10);
    expect(pxToMm(96)).toBeCloseTo(25.4, 10);
    expect(ptToCm(72)).toBeCloseTo(2.54, 10);
    expect(ptToInch(72)).toBeCloseTo(1, 10);
  });

  it('任意两两换算与先转 pt 再转出一致，往返回到原值', () => {
    for (const from of LENGTHS) {
      for (const to of LENGTHS) {
        const v = 37.25;
        const got = convertLength(v, from, to);
        expect(got).toBeCloseTo(fromPt(toPt(v, from), to), 10);
        expect(convertLength(got, to, from)).toBeCloseTo(v, 10);
      }
    }
  });

  it('同单位原样返回，单位类型判断正确', () => {
    expect(convertLength(12.5, 'pt', 'pt')).toBe(12.5);
    expect(toPt(10)).toBe(10);
    expect(fromPt(72)).toBe(72);
    expect(isLengthUnit('mm')).toBe(true);
    expect(isLengthUnit('inch')).toBe(false);
    expect(isAngleUnit('deg')).toBe(true);
    expect(isAngleUnit('px')).toBe(false);
  });
});

describe('角度换算', () => {
  it('度与弧度互转', () => {
    expect(degToRad(180)).toBeCloseTo(Math.PI, 10);
    expect(radToDeg(Math.PI)).toBeCloseTo(180, 10);
    expect(convertAngle(90, 'deg', 'rad')).toBeCloseTo(Math.PI / 2, 10);
    expect(convertAngle(Math.PI / 2, 'rad', 'deg')).toBeCloseTo(90, 10);
    expect(convertAngle(45, 'deg', 'deg')).toBe(45);
  });
});

describe('长度文字解析、换算与格式化', () => {
  it('带单位、空格、大小写和裸数字都能解析', () => {
    expect(parseLength('12.5pt')).toEqual({ value: 12.5, unit: 'pt' });
    expect(parseLength(' 10 MM ')).toEqual({ value: 10, unit: 'mm' });
    expect(parseLength('2 cm')).toEqual({ value: 2, unit: 'cm' });
    expect(parseLength('1in')).toEqual({ value: 1, unit: 'in' });
    expect(parseLength('-3.5px')).toEqual({ value: -3.5, unit: 'px' });
    expect(parseLength('18', 'mm')).toEqual({ value: 18, unit: 'mm' });
    expect(parseLength(18, 'mm')).toEqual({ value: 18, unit: 'mm' });
  });

  it('非法输入返回 undefined', () => {
    expect(parseLength('')).toBeUndefined();
    expect(parseLength('abc')).toBeUndefined();
    expect(parseLength('10em')).toBeUndefined();
    expect(parseLength('NaN')).toBeUndefined();
    expect(parseLength(Number.NaN)).toBeUndefined();
    expect(parseLength(Infinity)).toBeUndefined();
    expect(convertLengthText('10em', 'pt')).toBeUndefined();
  });

  it('一步换算并去掉小数尾零', () => {
    expect(convertLengthText('1in', 'mm')).toBe('25.4mm');
    expect(convertLengthText('25.4mm', 'pt')).toBe('72pt');
    expect(convertLengthText('10mm', 'pt', undefined, 3)).toBe('28.346pt');
    expect(convertLengthText('18', 'cm', 'mm')).toBe('1.8cm');
    expect(formatLength(72.004, 'pt')).toBe('72pt');
    expect(formatLength(Number.NaN, 'pt')).toBe('');
  });
});

describe('数值精度规整与浮点尾噪清理', () => {
  it('统一保留 3 位小数并去掉尾零', () => {
    expect(cleanNumber(251.77600000000007)).toBe(251.776);
    expect(String(cleanNumber(251.77600000000007))).toBe('251.776');
    expect(cleanNumber(45.00000000000001)).toBe(45);
    expect(cleanNumber(0.30000000000000004)).toBe(0.3);
    expect(cleanNumber(8.010567890000004)).toBe(8.011);
    expect(cleanNumber(1.23456789)).toBe(1.235);
    expect(cleanNumber(1.23456789, 5)).toBe(1.23457);
    expect(Number.isNaN(cleanNumber(Number.NaN))).toBe(true);
    expect(cleanNumber(Infinity)).toBe(Infinity);
  });
});
