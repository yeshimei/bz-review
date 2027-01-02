/**
 * 复习对外操作的边界测试（plan-ops）。
 *
 * 为什么要钉住：这几条是阅读器 / 面板 / 命令面板共用的入口，出错的表现都很安静——
 * 重复加入被记成新增、文件找不到却写了悬空条目、整批里有一半被静默吞掉。
 * 所以只测「结构化结果对不对」，不测界面。
 */
import { describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { addCards, addNote, addNotes, hasNote, removeNote, statusOf } from '../src/review/plan-ops';
import type { ReviewCard, ReviewDataManager, ReviewItem } from '../src/review/data';
import { t } from '../src/i18n/strings';

function item(filePath: string, extra: Partial<ReviewItem> = {}): ReviewItem {
  return { filePath, fileName: filePath.replace(/\.md$/, ''), ...extra } as ReviewItem;
}

function makeApp(files: string[]): App {
  const set = new Set(files);
  return { vault: { getAbstractFileByPath: (p: string) => (set.has(p) ? { path: p } : null) } } as unknown as App;
}

function makeDm(items: ReviewItem[] = []) {
  const state = [...items];
  const addItem = vi.fn(async (p: string) => {
    state.push(item(p));
  });
  const removeItem = vi.fn(async (p: string) => {
    const i = state.findIndex((x) => x.filePath === p);
    if (i >= 0) state.splice(i, 1);
  });
  const addItems = vi.fn(async (list: Array<{ filePath: string }>) => {
    let added = 0;
    for (const x of list) {
      if (state.some((s) => s.filePath === x.filePath)) continue;
      state.push(item(x.filePath));
      added += 1;
    }
    return { added, skipped: list.length - added, rejected: 0, overLimitMessage: '' };
  });
  const addCards = vi.fn(async (cards: readonly ReviewCard[]) => {
    return { added: cards.length, skipped: 0, keys: cards.map((c) => c.key) };
  });
  const dm = { loadItems: vi.fn(async () => [...state]), addItem, removeItem, addItems, addCards };
  return { dm: dm as unknown as ReviewDataManager, state, addItem, removeItem, addItems, addCards };
}

describe('hasNote / addNote', () => {
  it('空路径与找不到的文件都收敛成 notFound，不写任何东西', async () => {
    const { dm, addItem } = makeDm();
    const app = makeApp([]);
    expect(await hasNote(dm, '   ')).toBe(false);
    expect(await addNote(dm, app, '')).toEqual({ added: false, reason: 'notFound' });
    expect(await addNote(dm, app, 'nope.md')).toEqual({ added: false, reason: 'notFound' });
    expect(addItem).not.toHaveBeenCalled();
  });

  it('已经在计划里返回 exists，不重复写', async () => {
    const { dm, addItem } = makeDm([item('a.md')]);
    const res = await addNote(dm, makeApp(['a.md']), 'a.md');
    expect(res).toEqual({ added: false, reason: 'exists' });
    expect(addItem).not.toHaveBeenCalled();
  });

  it('新文件写入时用去扩展名的文件名当显示名', async () => {
    const { dm, addItem } = makeDm();
    const res = await addNote(dm, makeApp(['dir/读书笔记.md']), 'dir/读书笔记.md');
    expect(res).toEqual({ added: true });
    expect(addItem).toHaveBeenCalledWith('dir/读书笔记.md', '读书笔记');
  });

  it('查重与落盘之间被抢先插入时，按「已在复习中」而不是异常处理', async () => {
    const { dm, addItem } = makeDm();
    addItem.mockRejectedValueOnce(new Error(t('data.alreadyInReview')));
    expect(await addNote(dm, makeApp(['a.md']), 'a.md')).toEqual({ added: false, reason: 'exists' });
  });

  it('其它异常照常抛出，不被吞掉', async () => {
    const { dm, addItem } = makeDm();
    addItem.mockRejectedValueOnce(new Error('磁盘满了'));
    await expect(addNote(dm, makeApp(['a.md']), 'a.md')).rejects.toThrow('磁盘满了');
  });
});

describe('addNotes 批量计数', () => {
  it('批内重复、已存在、找不到、新增四类各归各位', async () => {
    const { dm, addItems } = makeDm([item('b.md')]);
    const app = makeApp(['a.md', 'b.md', 'c.md']);
    const res = await addNotes(dm, app, ['a.md', 'a.md', 'b.md', 'c.md', 'zzz.md', '  ']);
    expect(res).toEqual({ added: 2, exists: 2, notFound: 2 });
    expect(addItems).toHaveBeenCalledTimes(1);
    expect(addItems.mock.calls[0][0]).toEqual([
      { filePath: 'a.md', fileName: 'a' },
      { filePath: 'c.md', fileName: 'c' },
    ]);
  });

  it('全部无效时不发起写入', async () => {
    const { dm, addItems } = makeDm();
    const res = await addNotes(dm, makeApp([]), ['x.md']);
    expect(res).toEqual({ added: 0, exists: 0, notFound: 1 });
    expect(addItems).not.toHaveBeenCalled();
  });

  it('额度与拒绝信息原样透传，调用方才能说清为什么没加进去', async () => {
    const { dm, addItems } = makeDm();
    addItems.mockResolvedValueOnce({ added: 0, skipped: 0, rejected: 1, overLimitMessage: '已满 50 条' });
    const res = await addNotes(dm, makeApp(['a.md']), ['a.md']);
    expect(res.rejected).toBe(1);
    expect(res.overLimitMessage).toBe('已满 50 条');
  });

  it('非数组入参当空批处理，不炸', async () => {
    const { dm, addItems } = makeDm();
    const res = await addNotes(dm, makeApp([]), null as unknown as string[]);
    expect(res).toEqual({ added: 0, exists: 0, notFound: 0 });
    expect(addItems).not.toHaveBeenCalled();
  });
});

describe('removeNote', () => {
  it('不在计划里返回 false 且不调删除', async () => {
    const { dm, removeItem } = makeDm();
    expect(await removeNote(dm, 'a.md')).toBe(false);
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('在计划里删掉并返回 true', async () => {
    const { dm, removeItem, state } = makeDm([item('a.md')]);
    expect(await removeNote(dm, 'a.md')).toBe(true);
    expect(removeItem).toHaveBeenCalledWith('a.md');
    expect(state).toHaveLength(0);
  });
});

describe('addCards', () => {
  it('缺钥匙或缺正文的脏输入按 notFound 计，不入库', async () => {
    const { dm, addCards: write } = makeDm();
    const res = await addCards(dm, [
      { key: '', bookTitle: '', text: '没有钥匙' },
      { key: 'k2', bookTitle: '', text: '   ' },
      null as unknown as { key: string; bookTitle: string; text: string },
    ]);
    expect(res.added).toBe(0);
    expect(res.notFound).toBe(2);
    expect(write).not.toHaveBeenCalled();
  });

  it('合法卡入库时补上默认复习方式', async () => {
    const { dm, addCards: write } = makeDm();
    await addCards(dm, [{ key: 'k1', bookTitle: '', text: '一段原文' }]);
    const cards = write.mock.calls[0][0] as ReviewCard[];
    expect(cards).toHaveLength(1);
    expect(cards[0].key).toBe('k1');
    expect(String(cards[0].mode ?? '')).not.toBe('');
  });

  it('返回的 addedKeys 只含这次新进来、且没有现成内容的卡', async () => {
    const { dm } = makeDm();
    const res = await addCards(dm, [
      { key: 'k1', bookTitle: '', text: '一问一答', qa: { q: '1+1?', a: '2' } },
      { key: 'k2', bookTitle: '', text: '普通原文' },
    ]);
    expect(res.added).toBe(2);
    expect(res.addedKeys).toEqual(['k2']);
  });
});

describe('statusOf', () => {
  it('顺序与入参一致，没进计划的给空态而不是省略', async () => {
    const { dm } = makeDm([
      item('a.md', { nextReviewDate: '2026-12-20', stage: 3, phase: 'fsrs', totalReviews: 7 }),
    ]);
    const res = await statusOf(dm, ['zz.md', 'a.md', '']);
    expect(res.map((x) => x.path)).toEqual(['zz.md', 'a.md', '']);
    expect(res[0]).toMatchObject({ planned: false, nextReviewDate: null, stage: 0, phase: 'ladder', totalReviews: 0 });
    expect(res[1]).toMatchObject({ planned: true, nextReviewDate: '2026-12-20', stage: 3, phase: 'fsrs', totalReviews: 7 });
  });

  it('脏值与未知阶段收敛到默认档', async () => {
    const { dm } = makeDm([
      item('a.md', {
        stage: Number.NaN,
        phase: 'weird' as unknown as ReviewItem['phase'],
        totalReviews: Number.POSITIVE_INFINITY,
      }),
    ]);
    const res = await statusOf(dm, ['a.md']);
    expect(res[0].stage).toBe(0);
    expect(res[0].phase).toBe('ladder');
    expect(res[0].totalReviews).toBe(0);
  });

  it('空批直接返回，不读库', async () => {
    const { dm } = makeDm();
    const loadItems = (dm as unknown as { loadItems: () => Promise<ReviewItem[]> }).loadItems;
    expect(await statusOf(dm, [])).toEqual([]);
    expect(loadItems).not.toHaveBeenCalled();
  });
});
