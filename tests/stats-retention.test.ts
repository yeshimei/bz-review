/**
 * 记忆保持率换算（review/stats.ts 的 retentionPct）
 *
 * 历史落盘值是 0–100，运行时均值 / 当前 R 是 0–1 比例。两条来源必须归一到同一个
 * 人类百分比；历史值若被再乘 100 会显示成 8500%。这里钉住口径：≤1 按比例放大，
 * >1 视为已是百分值，边界与非有限数都不许放大。
 */
import { describe, expect, it } from 'vitest';
import { retentionPct } from '../src/review/stats';

describe('retentionPct：比例值与百分值归一', () => {
  it('0–1 比例与 0–100 历史值换算到同一个百分比', () => {
    expect(retentionPct(0.85)).toBe(85);
    expect(retentionPct(85)).toBe(85);
  });

  it('边界 0 / 1 / 100 不出现放大错误（8500% 这类）', () => {
    expect(retentionPct(0)).toBe(0);
    expect(retentionPct(1)).toBe(100);
    expect(retentionPct(100)).toBe(100);
  });

  it('比例值四舍五入到整数；已是百分值的直接取整，不再乘 100', () => {
    expect(retentionPct(0.5)).toBe(50);
    expect(retentionPct(0.996)).toBe(100);
    expect(retentionPct(85.4)).toBe(85);
    expect(retentionPct(85.6)).toBe(86);
  });

  it('空值 / 非有限数返回 null，不给 0 或 NaN 百分比', () => {
    expect(retentionPct(null)).toBeNull();
    expect(retentionPct(undefined)).toBeNull();
    expect(retentionPct(NaN)).toBeNull();
    expect(retentionPct(Infinity)).toBeNull();
  });
});
