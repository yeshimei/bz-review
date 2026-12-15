// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { TFile } from './helpers/obsidian-ui-mock';
import { setApp } from '../src/core/app';
import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider } from '../src/core/settings-provider';
import {
  ReviewDataManager,
  applyReviewSnapshot,
  getReviewFitFilePath,
  getReviewFilePath,
  loadFittedParams,
  planCounts,
  reverseSidesOf,
  saveFittedParams,
  isCardItem,
} from '../src/review/data';
import type { ReviewItem } from '../src/review/data';

const STORAGE = 'bz-review/storage';
const files = new Map<string, string>();
const index = new Map<string, TFile>();

function tf(path: string): TFile {
  const f = new TFile(path);
  const base = path.split('/').pop() ?? path;
  (f as unknown as { basename: string; extension: string }).basename = base.replace(/\.md$/, '');
  (f as unknown as { extension: string }).extension = base.includes('.') ? base.split('.').pop()! : '';
  return f;
}

function makeApp() {
  return {
    vault: {
      adapter: {
        exists: vi.fn(async (p: string) => files.has(p) || p === STORAGE || p === `${STORAGE}/.CORRUPT`),
        read: vi.fn(async (p: string) => { if (!files.has(p)) throw new Error('missing'); return files.get(p)!; }),
        write: vi.fn(async (p: string, c: string) => { files.set(p, c); }),
        rename: vi.fn(async (a: string, b: string) => { files.set(b, files.get(a) ?? ''); files.delete(a); }),
        remove: vi.fn(async (p: string) => { files.delete(p); }),
        stat: vi.fn(async () => ({ mtime: Date.now(), size: 1 })),
      },
      getAbstractFileByPath: vi.fn((p: string) => index.get(p) ?? null),
      read: vi.fn(async (f: TFile) => files.get(f.path) ?? ''),
      modify: vi.fn(async (f: TFile, c: string) => { files.set(f.path, c); }),
      create: vi.fn(async (p: string, c: string) => {
        if (files.has(p)) throw new Error('File already exists');
        files.set(p, c); const f = tf(p); index.set(p, f); return f;
      }),
      createFolder: vi.fn(async () => undefined),
    },
    metadataCache: { getFileCache: vi.fn(() => ({ tags: [{ tag: '#x' }, { tag: 'y' }, {}] })) },
  };
}

function note(over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: 'n1',
    filePath: 'notes/a.md',
    name: 'a',
    reviewStart: new Date().toISOString(),
    stage: 0,
    phase: 'ladder',
    stability: 1,
    difficulty: 0.3,
    reviewHistory: [],
    totalReviews: 0,
    averageConfidence: 0,
    nextReviewDate: new Date(Date.now() + 86400000).toISOString(),
    lastReviewed: null,
    lastDifficulty: null,
    completed: false,
    ...over,
  } as ReviewItem;
}

function card(key = 'reader:b:1', over: Record<string, unknown> = {}) {
  return { key, bookTitle: 'B', text: '划线', ...over };
}

function writeItems(items: unknown[]): void {
  files.set(`${STORAGE}/review.json`, JSON.stringify(items));
}

let app: ReturnType<typeof makeApp>;

beforeEach(() => {
  files.clear();
  index.clear();
  app = makeApp();
  setApp(app as never);
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, storagePath: STORAGE }));
  index.set('notes/a.md', tf('notes/a.md'));
  index.set('notes/b.md', tf('notes/b.md'));
  writeItems([]);
});

describe('ReviewDataManager · 读取归一', () => {
  it('loadItems 覆盖笔记/划线卡/缺文件/坏日期/旧阶段字段', async () => {
    writeItems([
      note({ nextReviewDate: new Date(Date.now() - 86400000).toISOString() }),
      { ...note({ id: 'c1', filePath: 'notes/c.md' }), completed: true, nextReviewDate: null },
      note({ id: 'c2', filePath: 'notes/b.md' }),
      note({ id: 'old', filePath: 'notes/b.md', stage: undefined, reviewStage: 3, phase: undefined, totalReviews: 2 }),
      note({ id: 'bad', filePath: 'notes/b.md', nextReviewDate: 'not-a-date', reviewStart: 'also-bad' }),
      note({ id: 'fallback', filePath: 'notes/b.md', nextReviewDate: 'bad', reviewStart: new Date().toISOString() }),
      note({ id: 'k1', kind: 'card', filePath: 'reader:b:1', card: card() }),
      note({ id: 'k2', kind: 'card', filePath: 'note:notes/c.md:1:2', card: card('note:notes/c.md:1:2', { sourceNote: { path: 'notes/c.md', from: 1, to: 2 } }) }),
      note({ id: 'x', filePath: 'notes/a.md', stability: 0, stabilityShort: undefined, difficulty: undefined }),
    ]);
    const dm = new ReviewDataManager(app as never);
    const items = await dm.loadItems();
    expect(items.length).toBe(9);
    const missing = items.find((i) => i.id === 'c1')!;
    expect(missing.isMissing).toBe(true);
    expect(missing.isOverdue).toBe(false);
    expect(items.find((i) => i.id === 'old')!.stage).toBe(2);
    expect(items.find((i) => i.id === 'old')!.phase).toBe('fsrs');
    expect(items.find((i) => i.id === 'bad')!.nextReviewDate).toBeNull();
    expect(items.find((i) => i.id === 'fallback')!.nextReviewDate).toBeTruthy();
    const cardItem = items.find((i) => i.id === 'k1')!;
    expect(isCardItem(cardItem)).toBe(true);
    expect(cardItem.isMissing).toBe(false);
    expect(items.find((i) => i.id === 'k2')!.isMissing).toBe(true);
    expect(items.find((i) => i.id === 'x')!.stabilityShort).toBeUndefined();
    expect(items.find((i) => i.id === 'x')!.difficulty).toBe(0.3);
    expect(items.find((i) => i.id === 'n1')!.isOverdue).toBe(true);
    expect(items.find((i) => i.filePath === 'notes/a.md')!.metaTags).toEqual(['x', 'y']);
    expect(planCounts(items)).toEqual({ notes: 7, cards: 2 });
  });

  it('loadItems 读到坏档时按坏档留档并返回空', async () => {
    files.set(`${STORAGE}/review.json`, '{not json');
    const dm = new ReviewDataManager(app as never);
    expect(await dm.loadItems()).toEqual([]);
    expect(app.vault.adapter.write).toHaveBeenCalled();
  });
});

describe('ReviewDataManager · 增删改与事务', () => {
  it('addItem 去重、配额与正常写入', async () => {
    const dm = new ReviewDataManager(app as never);
    const added = await dm.addItem('notes/a.md', 'a');
    expect(added.filePath).toBe('notes/a.md');
    await expect(dm.addItem('notes/a.md', 'a')).rejects.toThrow();
    const items = await dm.loadItems();
    expect(items.length).toBe(1);
    expect(items[0].name).toBe('a');
  });

  it('addItems 批量去重且空路径跳过', async () => {
    const dm = new ReviewDataManager(app as never);
    const res = await dm.addItems([
      { filePath: 'notes/a.md' },
      { filePath: 'notes/a.md' },
      { filePath: '' },
      { filePath: 'notes/b.md', fileName: '乙' },
    ]);
    expect(res.added).toBe(2);
    expect(res.skipped).toBe(2);
    expect((await dm.loadItems()).map((i) => i.filePath)).toContain('notes/b.md');
  });

  it('addCards 支持去重、正文/媒体判定、排期与牌组', async () => {
    const dm = new ReviewDataManager(app as never);
    const res = await dm.addCards([
      { ...card('reader:b:1'), text: '  ' },
      { ...card('reader:b:2'), text: '正文' },
      { ...card('reader:b:2'), text: '重复' },
      { ...card('reader:b:3'), text: '', media: { images: ['x.png'] } },
    ] as never, new Map([['reader:b:2', { stage: 4, phase: 'fsrs' }]]), 'Deck');
    expect(res.added).toBe(2);
    expect(res.skipped).toBe(2);
    const items = await dm.loadItems();
    const b2 = items.find((i) => i.filePath === 'reader:b:2')!;
    expect(b2.stage).toBe(4);
    expect(b2.deck).toBe('Deck');
    expect(items.find((i) => i.filePath === 'reader:b:3')).toBeTruthy();
  });

  it('updateItem / updateItemMeta / updateCard / 标题 / 模板 / 媒体', async () => {
    const dm = new ReviewDataManager(app as never);
    await dm.addItem('notes/a.md', 'a');
    await dm.updateItem('notes/a.md', (it) => { it.pinned = true; });
    let items = await dm.loadItems();
    expect(items[0].pinned).toBe(true);
    await expect(dm.updateItem('missing.md', () => undefined)).rejects.toThrow();

    await dm.updateItemMeta('notes/a.md', { deck: ' D ', tags: [' x ', '', 'y'] });
    items = await dm.loadItems();
    expect(items[0].deck).toBe('D');
    expect(items[0].tags).toEqual(['x', 'y']);
    expect(await dm.updateItemMeta('missing.md', { deck: 'D' })).toBe(false);
    await dm.updateItemMeta('notes/a.md', { deck: '', tags: [] });
    items = await dm.loadItems();
    expect(items[0].deck).toBeUndefined();
    expect(items[0].tags).toBeUndefined();

    await dm.addCards([card('reader:b:1', { qa: { q: '问', a: '答', at: 1 } })]);
    expect(await dm.updateCard('reader:b:1', { comment: '想法' })).toBe(true);
    expect(await dm.updateCard('missing', { comment: 'x' })).toBe(false);
    expect(await dm.updateCardTitle('reader:b:1', '新标题')).toBe(true);
    expect((await dm.loadItems()).find((i) => i.filePath === 'reader:b:1')!.card!.displayTitle).toBe('新标题');
    expect(await dm.updateCardTitle('reader:b:1', null)).toBe(true);
    expect(await dm.updateCardTitle('missing', 'x')).toBe(false);
    expect(await dm.updateCardTemplate('reader:b:1', { front: ['q'], back: ['a'] })).toBe(true);
    expect(await dm.updateCardTemplate('reader:b:1', null)).toBe(true);
    expect(await dm.updateCardTemplate('missing', null)).toBe(false);
    expect(await dm.updateCardMedia('reader:b:1', { media: null, occlusion: null, mode: 'plain' })).toBe(true);
    expect(await dm.updateCardMedia('missing', { mode: 'plain' })).toBe(false);
  });

  it('createReverseCard 覆盖缺卡/缺问答/重复/成功与草稿', async () => {
    const dm = new ReviewDataManager(app as never);
    await dm.addCards([card('reader:b:1', { qa: { q: '', a: '', at: 1 } })]);
    expect((await dm.createReverseCard('missing')).ok).toBe(false);
    expect((await dm.createReverseCard('reader:b:1')).ok).toBe(false);
    await dm.updateCard('reader:b:1', { qa: { q: '问', a: '答', at: 1 } });
    const ok = await dm.createReverseCard('reader:b:1', { q: '新问', a: '新答' });
    expect(ok.ok).toBe(true);
    const rev = (await dm.loadItems()).find((i) => i.filePath === 'reader:b:1#rev')!;
    expect(rev.card!.text).toBe('新答');
    expect(rev.card!.qa!.q).toBe('新问');
    expect((await dm.createReverseCard('reader:b:1')).ok).toBe(false);
  });

  it('removeItem / removeItems / restoreItem / 回收站恢复与清空', async () => {
    const dm = new ReviewDataManager(app as never);
    await dm.addItems([{ filePath: 'notes/a.md' }, { filePath: 'notes/b.md' }]);
    const target = (await dm.loadItems())[0];
    await dm.removeItem('notes/a.md');
    expect((await dm.loadItems()).length).toBe(1);
    await dm.restoreItem(target);
    expect((await dm.loadItems()).length).toBe(2);
    expect(await dm.removeItems(['notes/a.md', 'notes/b.md', 'none'])).toBe(2);
    expect(await dm.restoreFromTrash(['notes/a.md'])).toBe(1);
    expect(await dm.restoreFromTrash(['nope'])).toBe(0);
    await dm.clearTrash();
  });

  it('replaceAll / shiftAllNextReview / postponeItems / setNextReview / restoreSnapshot', async () => {
    const dm = new ReviewDataManager(app as never);
    await dm.replaceAll([note()]);
    expect((await dm.loadItems()).length).toBe(1);
    expect(await dm.shiftAllNextReview(-1)).toBe(0);
    expect(await dm.shiftAllNextReview(86400000)).toBe(1);
    expect(await dm.postponeItems(['notes/a.md'], 2)).toBe(1);
    expect(await dm.postponeItems(['missing'], 2)).toBe(0);
    expect(await dm.setNextReview('notes/a.md', 'bad')).toBe(false);
    expect(await dm.setNextReview('notes/a.md', new Date(Date.now() + 5 * 86400000).toISOString())).toBe(true);
    expect(await dm.setNextReview('missing', new Date().toISOString())).toBe(false);
    const snap = { ...(await dm.loadItems())[0], pinned: true };
    expect(await dm.restoreSnapshot('notes/a.md', snap)).toBe(true);
    expect(await dm.restoreSnapshot('missing', { pinned: true })).toBe(false);
  });

  it('重命名与文件夹改名覆盖单条、重复目标与卡片钥匙', async () => {
    const dm = new ReviewDataManager(app as never);
    await dm.addItems([{ filePath: 'notes/a.md' }, { filePath: 'notes/b.md' }]);
    await dm.addCards([card('note:notes/a.md:1:2', { sourceNote: { path: 'notes/a.md', from: 1, to: 2 } })]);
    expect(await dm.updateFilePath('notes/a.md', 'notes/c.md', 'c')).toBe(true);
    expect(await dm.updateFilePath('notes/none.md', 'notes/x.md', 'x')).toBe(false);
    const moved = await dm.updateFolderPath('notes', 'archive');
    expect(moved).toBeGreaterThan(0);
    expect(await dm.updateFolderPath('', 'x')).toBe(0);
    expect(await dm.updateFolderPath('archive', 'archive')).toBe(0);
  });

  it('adoptLegacyMedia 无卡时零改动', async () => {
    const dm = new ReviewDataManager(app as never);
    await dm.addItem('notes/a.md', 'a');
    expect(await dm.adoptLegacyMedia()).toBe(0);
  });
});

describe('复习数据纯函数与拟合参数', () => {
  it('applyReviewSnapshot 优先 id，身份字段保留当前值', () => {
    const items = [note()];
    const out = applyReviewSnapshot(items, 'old.md', { id: 'n1', filePath: 'old.md', name: 'old', pinned: true });
    expect(out).toBe(items[0]);
    expect(out!.filePath).toBe('notes/a.md');
    expect(out!.name).toBe('a');
    expect(out!.pinned).toBe(true);
    expect(applyReviewSnapshot([note()], 'none', {})).toBeNull();
  });

  it('reverseSidesOf 有草稿用草稿，无草稿机械对调', () => {
    expect(reverseSidesOf('q', 'a').text).toBe('q');
    const d = reverseSidesOf('q', 'a', { q: ' nq ', a: ' na ' });
    expect(d).toEqual({ text: 'na', displayTitle: 'na', q: 'nq', a: 'na' });
  });

  it('拟合参数覆盖缺失/旧契约/脏值/正常与保存', async () => {
    expect(await loadFittedParams(app as never)).toBeNull();
    files.set(getReviewFitFilePath(), JSON.stringify({ w: [1, 2] }));
    expect(await loadFittedParams(app as never)).toBeNull();
    files.set(getReviewFitFilePath(), JSON.stringify({ w: Array(34).fill(1), version: 2 }));
    expect(await loadFittedParams(app as never)).not.toBeNull();
    files.set(getReviewFitFilePath(), JSON.stringify({ w: Array(33).fill(1), version: 2 }));
    expect(await loadFittedParams(app as never)).toBeNull();
    files.set(getReviewFitFilePath(), JSON.stringify({ w: Array(8).fill(1).map((_, i) => (i === 0 ? 'x' : 1)) }));
    expect(await loadFittedParams(app as never)).toBeNull();
    const fit = { w: Array(34).fill(0.5), fitAt: new Date().toISOString(), fitCount: 3, full: true, version: 2 };
    await saveFittedParams(app as never, fit);
    expect(await loadFittedParams(app as never)).not.toBeNull();
  });

  it('文件路径跟随设置', () => {
    expect(getReviewFilePath()).toBe(`${STORAGE}/review.json`);
  });
});