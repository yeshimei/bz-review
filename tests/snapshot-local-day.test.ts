/**
 * 快照按本地自然日去重（review/snapshot.ts 的 hasLocalSnapshot）
 *
 * 旧口径按 UTC 切天：国内凌晨 0–8 点当天第二份快照会被误判成同一天跳过，丢份。
 * 文件名戳仍是 UTC（排序键），但「今天留过没有」按本地日历日判。这里钉住：
 * 跨 UTC 零点仍属同一本地日的两次调用落到同一个日键；不同本地日必判新一份。
 */
import { describe, expect, it } from 'vitest';
import { hasLocalSnapshot, snapshotName } from '../src/review/snapshot';

/* 本地日历日构造，不依赖主机时区换算出的日期串 */
const morning = new Date(2026, 11, 12, 7, 0, 0);
const night = new Date(2026, 11, 12, 23, 0, 0);
const early = new Date(2026, 11, 12, 0, 30, 0);
const nextDay = new Date(2026, 11, 13, 8, 0, 0);

describe('hasLocalSnapshot：本地日去重', () => {
  it('跨 UTC 零点但同一本地日：两次调用判为已留过（凌晨不丢份）', () => {
    const names = [snapshotName(morning)];
    expect(hasLocalSnapshot(names, morning)).toBe(true);
    expect(hasLocalSnapshot(names, night)).toBe(true);
  });

  it('本地凌晨与当天白天：UTC 日期不同也认同一天', () => {
    const names = [snapshotName(early)];
    expect(hasLocalSnapshot(names, morning)).toBe(true);
    expect(hasLocalSnapshot(names, night)).toBe(true);
  });

  it('不同本地日判定为没有留过，必须新留一份', () => {
    const names = [snapshotName(morning)];
    expect(hasLocalSnapshot(names, nextDay)).toBe(false);
  });

  it('空列表与认不出的文件名返回 false，绝不猜', () => {
    expect(hasLocalSnapshot([], morning)).toBe(false);
    expect(hasLocalSnapshot(['review.json'], morning)).toBe(false);
    expect(hasLocalSnapshot(['随手放的.json'], night)).toBe(false);
  });
});
