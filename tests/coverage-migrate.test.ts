import { beforeEach, describe, expect, it, vi } from 'vitest';

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a) }));
const flow = vi.hoisted(() => ({ value: 'ok' }));
vi.mock('../src/core/flow-dialog', () => ({ openFlowDialog: async () => flow.value }));

import { bzStatsOfItems, copyReviewData, importFromBzWithConfirm, migrateFromBz, peekBzImport } from '../src/data/migrate';
import { setApp } from '../src/core/app';

const files = new Map<string, string>();
const adapter = {
  mkdir: vi.fn(async () => undefined),
  exists: vi.fn(async (p: string) => files.has(p)),
  read: vi.fn(async (p: string) => { if (!files.has(p)) throw new Error('no'); return files.get(p)!; }),
  write: vi.fn(async (p: string, c: string) => { files.set(p, c); }),
};
const app = { vault: { adapter, getAbstractFileByPath: () => null, createFolder: async () => undefined } } as never;
const settings = { storagePath: 'bz-review/storage' } as never;

beforeEach(() => {
  files.clear();
  setApp(app);
  noticeFn.mockReset();
  flow.value = 'ok';
  adapter.mkdir.mockClear();
  adapter.write.mockClear();
});

describe('数据迁移 · 统计与窥视', () => {
  it('统计坏字段与到期数', () => {
    const stats = bzStatsOfItems([
      null,
      1,
      { completed: false, nextReviewDate: '2020-01-01', totalReviews: 3 },
      { completed: true, nextReviewDate: '2020-01-01', totalReviews: 4 },
      { nextReviewDate: 'bad', totalReviews: Number.NaN, reviewHistory: [1, 2] },
      { totalReviews: -1, reviewHistory: [1, 2, 3] },
    ] as never[]);
    expect(stats.notes).toBe(6);
    expect(stats.due).toBe(1);
    expect(stats.reviews).toBe(12);
  });

  it('peek 正常、非数组、坏 JSON、读不到', async () => {
    files.set('CONFIG/STORAGE/review.json', JSON.stringify([{ totalReviews: 1 }]));
    expect((await peekBzImport(app))?.notes).toBe(1);
    files.set('CONFIG/STORAGE/review.json', '{}');
    expect(await peekBzImport(app)).toBeNull();
    files.set('CONFIG/STORAGE/review.json', '{bad');
    expect(await peekBzImport(app)).toBeNull();
    files.delete('CONFIG/STORAGE/review.json');
    expect(await peekBzImport(app)).toBeNull();
  });
});

describe('数据迁移 · 复制目录', () => {
  it('源空/同目录直接返回', async () => {
    expect(await copyReviewData(app, '', 'x')).toEqual({ copied: [], kept: [] });
    expect(await copyReviewData(app, 'x', 'x')).toEqual({ copied: [], kept: [] });
  });

  it('跳过空壳、保留目标已有、复制成功', async () => {
    files.set('old/review.json', '[]');
    files.set('old/review-quiz.json', '{"q":1}');
    files.set('old/review-fit.json', '{"f":1}');
    files.set('new/review-quiz.json', '{"keep":1}');
    const res = await copyReviewData(app, 'old/', 'new/');
    expect(res.copied).toContain('review-fit.json');
    expect(res.kept).toContain('review-quiz.json');
    expect(adapter.mkdir).toHaveBeenCalledWith('new');
  });

  it('写失败记入 kept；源读失败跳过', async () => {
    files.set('old/review.json', '{"a":1}');
    adapter.write.mockRejectedValueOnce(new Error('disk'));
    const res = await copyReviewData(app, 'old', 'new');
    expect(res.kept).toContain('review.json');
  });
});

describe('数据迁移 · 从 bz 导入', () => {
  it('没有 bz 数据', async () => {
    const r = await migrateFromBz(app, settings);
    expect(r.ok).toBe(false);
  });

  it('目标已有数据 / 坏文件都不覆盖', async () => {
    files.set('CONFIG/STORAGE/review.json', '[]');
    files.set('bz-review/storage/review.json', JSON.stringify([{ id: 1 }]));
    expect((await migrateFromBz(app, settings)).ok).toBe(false);
    files.set('bz-review/storage/review.json', 'oops');
    expect((await migrateFromBz(app, settings)).ok).toBe(false);
  });

  it('源不可读与解析失败', async () => {
    files.set('CONFIG/STORAGE/review.json', '[]');
    files.set('bz-review/storage/review.json', '[]');
    adapter.read.mockRejectedValue(new Error('bad'));
    expect((await migrateFromBz(app, settings)).ok).toBe(false);
    adapter.read.mockImplementation(async (p: string) => { if (!files.has(p)) throw new Error('no'); return files.get(p)!; });
    files.set('CONFIG/STORAGE/review.json', '{bad');
    expect((await migrateFromBz(app, settings)).ok).toBe(false);
  });

  it('成功导入并提示超限', async () => {
    files.set('CONFIG/STORAGE/review.json', JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ id: i }))));
    files.set('bz-review/storage/review.json', '[]');
    const r = await migrateFromBz(app, settings);
    expect(r.ok).toBe(true);
    expect(r.imported).toBe(60);
    expect(r.message).toBeTruthy();
  });

  it('写盘失败返回原因', async () => {
    files.set('CONFIG/STORAGE/review.json', '[]');
    adapter.write.mockRejectedValueOnce(new Error('disk full'));
    const r = await migrateFromBz(app, settings);
    expect(r.ok).toBe(false);
  });

  it('确认动线：无数据、取消、成功', async () => {
    await importFromBzWithConfirm(app, settings);
    expect(noticeFn).toHaveBeenCalled();
    files.set('CONFIG/STORAGE/review.json', '[]');
    flow.value = 'cancel';
    await importFromBzWithConfirm(app, settings);
    expect(noticeFn).toHaveBeenCalled();
    flow.value = 'ok';
    await importFromBzWithConfirm(app, settings);
    expect(noticeFn).toHaveBeenCalled();
  });
});