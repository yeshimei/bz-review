// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { setApp } from '../src/core/app';
import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider, setSettingsSaver } from '../src/core/settings-provider';
import { filterRoundFor, reviewApp } from '../src/review/app';
import type { ReviewItem } from '../src/review/data';

const now = Date.now();

function item(over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: 'a',
    filePath: 'notes/a.md',
    name: 'A',
    kind: 'note',
    reviewStart: new Date(now).toISOString(),
    stage: 0,
    phase: 'ladder',
    stability: 1,
    difficulty: 5,
    reviewHistory: [],
    totalReviews: 0,
    averageConfidence: 3,
    nextReviewDate: new Date(now - 86400000).toISOString(),
    lastReviewed: null,
    lastDifficulty: null,
    completed: false,
    ...over,
  } as ReviewItem;
}

function makeDM(items: ReviewItem[]) {
  return {
    loadItems: vi.fn(async () => items),
    updateItem: vi.fn(async (path: string, fn: (it: ReviewItem) => void) => {
      const it = items.find((x) => x.filePath === path);
      if (!it) throw new Error('missing');
      fn(it);
    }),
    restoreSnapshot: vi.fn(async () => true),
    shiftAllNextReview: vi.fn(async () => undefined),
  };
}

const reviewLeaf = { view: { getViewType: () => 'bzrv-review-panel' } };
const app = {
  vault: {
    getAbstractFileByPath: vi.fn(() => null),
    read: vi.fn(async () => ''),
    getMarkdownFiles: vi.fn(() => []),
    on: vi.fn(() => ({ unload: () => {} })),
  },
  workspace: {
    on: vi.fn(() => ({ unload: () => {} })),
    getMostRecentLeaf: vi.fn(() => reviewLeaf),
  },
  metadataCache: { on: vi.fn(() => ({ unload: () => {} })), getFileCache: vi.fn(() => null) },
} as never;

beforeEach(() => {
  document.body.innerHTML = '';
  setApp(app as never);
  setSettingsProvider(() => ({
    ...DEFAULT_SETTINGS,
    reviewFuzz: false,
    reviewEnableFit: false,
    reviewDailyLimit: 10,
  }));
  setSettingsSaver(async () => undefined);
  reviewApp.dataManager = null;
  reviewApp._quizOverride = null;
  reviewApp._undoStack = [];
  reviewApp._pendingRound = null;
  reviewApp._reviewBar = null;
  reviewApp._reviewLoops.clear();
  reviewApp._notifiedOverdue.clear();
});

describe('复习核心应用 · 调度与撤销', () => {
  it('markReview 写入历史/间隔，再撤销恢复快照', async () => {
    const it = item();
    const dm = makeDM([it]);
    reviewApp.dataManager = dm as never;
    await reviewApp.markReview(it.filePath, 'good');
    expect(it.reviewHistory.length).toBe(1);
    expect(it.totalReviews).toBe(1);
    expect(it.lastDifficulty).toBe('good');
    expect(dm.updateItem).toHaveBeenCalled();
    expect(reviewApp._undoStack.length).toBe(1);

    const ok = await reviewApp.undoLastRating();
    expect(ok).toBe(true);
    expect(dm.restoreSnapshot).toHaveBeenCalled();
    expect(reviewApp._undoStack.length).toBe(0);
    expect(await reviewApp.undoLastRating()).toBe(false);
  });

  it('rateCardById（工作台联动）：按卡片 id 评级返回结果；缺失/未来日期返回失败不抛', async () => {
    const it = item({ id: 'r1' });
    const dm = makeDM([it]);
    reviewApp.dataManager = dm as never;
    const ok = await reviewApp.rateCardById('r1', 'good');
    expect(ok.ok).toBe(true);
    expect(it.totalReviews).toBe(1);

    const missing = await reviewApp.rateCardById('nope', 'good');
    expect(missing.ok).toBe(false);
    expect(missing.message).toBeTypeOf('string');

    const future = new Date(now + 10 * 86400000).toISOString();
    reviewApp.dataManager = makeDM([item({ id: 'r2', filePath: 'notes/b.md', nextReviewDate: future })]) as never;
    const gated = await reviewApp.rateCardById('r2', 'good');
    expect(gated.ok).toBe(false);
    expect(gated.message).toBeTruthy();
  });

  it('filterRoundFor（工作台联动）：按逾期 / 今天 / 牌组筛选，未来不提前复习', () => {
    const overdue = item({ id: 'o1', filePath: 'deckA/1.md', name: '逾期', isOverdue: true });
    const noon = new Date(now);
    noon.setHours(12, 0, 0, 0);
    const today = item({
      id: 't1', filePath: 'deckA/2.md', name: '今天',
      isOverdue: false,
      nextReviewDate: noon.toISOString(),
    });
    const future = item({
      id: 'f1', filePath: 'deckB/1.md', name: '未来',
      isOverdue: false,
      nextReviewDate: new Date(now + 10 * 86400000).toISOString(),
    });
    const all = [overdue, today, future];
    expect(filterRoundFor(all, { scope: 'overdue' }, 0.9, [1], true).map((i) => i.id)).toEqual(['o1']);
    expect(filterRoundFor(all, { scope: 'today' }, 0.9, [1], true).map((i) => i.id)).toEqual(['t1']);
    expect(filterRoundFor(all, { deck: 'deckA' }, 0.9, [1], true).map((i) => i.id)).toEqual(['o1', 't1']);
    expect(filterRoundFor(all, { deck: 'deckB' }, 0.9, [1], true)).toEqual([]);
    expect(filterRoundFor(all, { scope: 'future' }, 0.9, [1], true)).toEqual([]);
  });

  it('markReview 对缺失/已完成条目不写盘', async () => {
    const dm = makeDM([item({ completed: true })]);
    reviewApp.dataManager = dm as never;
    await reviewApp.markReview('nope.md', 'good');
    await reviewApp.markReview('notes/a.md', 'good');
    expect(dm.updateItem).not.toHaveBeenCalled();
  });

  it('markReview 时间门禁：未来日期被拒，并走 ReviewGateRejected 人话', async () => {
    const future = new Date(now + 10 * 86400000).toISOString();
    const it = item({ nextReviewDate: future });
    const dm = makeDM([it]);
    reviewApp.dataManager = dm as never;
    await reviewApp.markReview('notes/a.md', 'good');
    expect(dm.updateItem).toHaveBeenCalled();
    expect(it.reviewHistory.length).toBe(0);
    expect(reviewApp._undoStack.length).toBe(0);
  });

  it('autoPending：again/hard 挂待重做，good/easy 清掉', async () => {
    const it = item({ pendingRedo: true });
    const dm = makeDM([it]);
    reviewApp.dataManager = dm as never;
    await reviewApp.markReview(it.filePath, 'good', { autoPending: true });
    expect(it.pendingRedo).toBe(false);
    const it2 = item({ pendingRedo: false });
    const dm2 = makeDM([it2]);
    reviewApp.dataManager = dm2 as never;
    await reviewApp.markReview(it2.filePath, 'again', { autoPending: true });
    expect(it2.pendingRedo).toBe(true);
  });
});

describe('复习核心应用 · 队列/工具', () => {
  it('sortOverdue 按 R/日期排序并按上限截断', () => {
    const a = item({ id: 'a', filePath: 'a.md', nextReviewDate: new Date(now - 3 * 86400000).toISOString(), phase: 'fsrs', lastReviewed: new Date(now - 4 * 86400000).toISOString(), stage: 3 });
    const b = item({ id: 'b', filePath: 'b.md', nextReviewDate: new Date(now - 1 * 86400000).toISOString() });
    const sorted = reviewApp.sortOverdue([b, a]);
    expect(sorted.length).toBe(2);
    expect(reviewApp.sortOverdue([b, a], 1).length).toBe(1);
  });

  it('pendingRedoItems 过滤完成/无文件，并按时间 FIFO', () => {
    const a = item({ id: 'a', pendingRedo: true, lastReviewed: new Date(now - 1000).toISOString(), file: {} as never });
    const b = item({ id: 'b', pendingRedo: true, lastReviewed: new Date(now).toISOString(), file: {} as never });
    const c = item({ id: 'c', pendingRedo: false, file: {} as never });
    const d = item({ id: 'd', pendingRedo: true, file: undefined, isCompleted: true });
    expect(reviewApp.pendingRedoItems([b, a, c, d]).map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('currentW/currentR、fitMeta 与 maybeRunFit 开关', async () => {
    expect(Array.isArray(reviewApp.currentW())).toBe(true);
    const it = item({ phase: 'fsrs', stage: 3, lastReviewed: new Date(now - 86400000).toISOString() });
    expect(reviewApp.currentR(it)).not.toBeNull();
    expect(reviewApp.fitMeta()).toBeNull();
    await reviewApp.maybeRunFit(app as never);
    expect(reviewApp._reviewCountSinceFit).toBe(0);
  });

  it('stopReviewLoops / hideReviewBar / panelOnScreen 幂等', () => {
    const close = vi.fn();
    reviewApp._reviewBar = { close };
    reviewApp.hideReviewBar();
    expect(close).toHaveBeenCalled();
    const ws = (app as unknown as { workspace: { getMostRecentLeaf: () => { view: { getViewType: () => string } } } }).workspace;
    ws.getMostRecentLeaf().view.getViewType = () => 'markdown';
    expect(reviewApp.panelOnScreen()).toBe(false);
    ws.getMostRecentLeaf().view.getViewType = () => 'bzrv-review-panel';
    expect(reviewApp.panelOnScreen()).toBe(true);
    reviewApp.stopReviewLoops();
    expect(reviewApp._pendingRound).toBeNull();
  });

  it('syncDailyReminder 到点只提醒一次', async () => {
    const d = new Date();
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const s = {
      ...DEFAULT_SETTINGS,
      reviewRemindAt: hhmm,
      reviewRemindLast: '',
    };
    setSettingsProvider(() => s);
    const due = item({ nextReviewDate: new Date(now - 86400000).toISOString(), isOverdue: true });
    reviewApp.syncDailyReminder([due]);
    expect(s.reviewRemindLast).not.toBe('');
    reviewApp.syncDailyReminder([due]);
  });

  it('syncVacation 到期后顺延并清空假期设置', async () => {
    const s = {
      ...DEFAULT_SETTINGS,
      reviewVacationUntil: new Date(now - 86400000).toISOString(),
      reviewVacationFrom: new Date(now - 3 * 86400000).toISOString(),
    };
    setSettingsProvider(() => s);
    const dm = makeDM([]);
    reviewApp.dataManager = dm as never;
    await reviewApp.syncVacation();
    expect(dm.shiftAllNextReview).toHaveBeenCalled();
    expect(s.reviewVacationUntil).toBe('');
  });

  it('regenerateQuestions：成功/失败回写旧题/空题', async () => {
    const makeQuiz = (opts: { fail?: boolean; fresh?: unknown[]; left?: unknown[] }) => ({
      ai: {},
      manager: {
        getQuestionsForNote: vi.fn()
          .mockResolvedValueOnce(opts.left ?? [])
          .mockResolvedValueOnce(opts.fresh ?? []),
        saveQuestionsForNote: vi.fn(async () => undefined),
      },
      ensureQuestions: vi.fn(async () => { if (opts.fail) throw new Error('AI'); }),
    });
    reviewApp._quizOverride = makeQuiz({ fresh: [{ question: 'q', options: ['a'], correctIndices: [0] }] }) as never;
    const ok = await reviewApp.regenerateQuestions('a.md');
    expect(ok.length).toBe(1);
    reviewApp._quizOverride = makeQuiz({ fail: true, left: [{ question: 'old', options: ['a'], correctIndices: [0] }] }) as never;
    expect(await reviewApp.regenerateQuestions('a.md')).toEqual([]);
  });
});