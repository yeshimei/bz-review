// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const uiStub = vi.hoisted(() => {
  class UIManager {
    popup: HTMLElement | null = document.createElement('div');
    wSource: (() => number[]) | null = null;
    onRequestClose: (() => void) | null = null;
    embeddedOnClose: (() => void) | null = null;
    embeddedCleanup: (() => void) | null = null;
    showMain = vi.fn(async () => undefined);
    hideMain = vi.fn();
    refreshPanel = vi.fn(async () => undefined);
    releaseEmbedded = vi.fn();
    detachToBody = vi.fn();
    destroy = vi.fn();
    openBooks = vi.fn(async () => undefined);
    openManager = vi.fn(async () => undefined);
    openSettings = vi.fn(async () => undefined);
    openAchievements = vi.fn(async () => undefined);
    focusCardKey = vi.fn(async () => undefined);
    showDifficultyDialog = vi.fn((_item: unknown, cb: (d: string) => void) => cb('good'));
    mountInto = vi.fn();
    mountEmbedActions = vi.fn();
    goHome = vi.fn();
    clearEmbed = vi.fn();
    releaseView = vi.fn();
  }
  return { UIManager };
});

const flowStub = vi.hoisted(() => ({ openAddToReviewFlow: vi.fn(async () => undefined) }));
const wizardStub = vi.hoisted(() => ({ openCardWizard: vi.fn() }));
const statsStub = vi.hoisted(() => ({ showStatsModal: vi.fn(async () => undefined), closeStatsModal: vi.fn() }));
const quizStub = vi.hoisted(() => ({ openQuizPanel: vi.fn(async () => undefined), unloadQuizPanel: vi.fn() }));
const embedStub = vi.hoisted(() => ({ route: null as null | { openReviewTab: () => void } }));
const confirmStub = vi.hoisted(() => ({ confirmRemovePlan: vi.fn(async () => false) }));

vi.mock('../src/review/ui', () => ({ UIManager: uiStub.UIManager }));
vi.mock('../src/review/add-flow', () => flowStub);
vi.mock('../src/review/card-wizard', () => wizardStub);
vi.mock('../src/review/stats-ui', () => statsStub);
vi.mock('../src/review/quiz-panel', () => quizStub);
vi.mock('../src/review/confirm-flows', () => confirmStub);
vi.mock('../src/review/reader-embed', () => ({
  embeddedReviewRoute: () => embedStub.route,
}));
vi.mock('../src/review/watch', () => ({
  ReviewWatcher: class {
    onVaultCreate = vi.fn();
    onVaultRename = vi.fn();
    onVaultDelete = vi.fn();
    destroy = vi.fn();
  },
}));
vi.mock('../src/core/domain-bus', () => ({
  onDomainEvent: vi.fn(() => () => {}),
  emitDomainEvent: vi.fn(),
}));

import { TFile, TFolder } from './helpers/obsidian-ui-mock';
import { setApp } from '../src/core/app';
import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider } from '../src/core/settings-provider';
import {
  ensureReview,
  unloadReview,
  openReviewPanel,
  openReviewReport,
  openReviewBooks,
  openReviewCardManager,
  openQuizPractice,
  reviewAddCurrent,
  reviewAddSelection,
  reviewAddPath,
  reviewRemoveCurrent,
  reviewJumpOverdue,
  reviewStart,
  reviewMarkDialog,
  reviewMarkRating,
  openCardWizardForAdd,
  openCardWizardForRegen,
  openCardWizardForEdit,
  fillCardContent,
  generateCardRegenerateDraft,
  applyCardRegenerateDraft,
  dataManager,
  uiManager,
} from '../src/review/index';
import { getReviewPlanApi } from '../src/review/reader-api';
import { reviewApp } from '../src/review/app';

const STORAGE = 'bz-review/storage';
const files = new Map<string, string>();
const index = new Map<string, TFile>();

function tf(path: string): TFile {
  const f = new TFile(path);
  (f as unknown as { basename: string; extension: string }).basename = (path.split('/').pop() ?? '').replace(/\.md$/, '');
  (f as unknown as { extension: string }).extension = 'md';
  return f;
}

const noteFile = tf('notes/a.md');

function seed(items: unknown[]) {
  files.set(`${STORAGE}/review.json`, JSON.stringify(items));
}

function item(over: Record<string, unknown> = {}) {
  return {
    id: 'n1', filePath: 'notes/a.md', name: 'a', reviewStart: new Date().toISOString(),
    stage: 0, phase: 'ladder', stability: 1, difficulty: 0.3, reviewHistory: [],
    totalReviews: 0, averageConfidence: 0,
    nextReviewDate: new Date(Date.now() - 86400000).toISOString(),
    lastReviewed: null, lastDifficulty: null, completed: false, ...over,
  };
}

function makeApp() {
  return {
    vault: {
      adapter: {
        exists: async (p: string) => files.has(p) || p === STORAGE,
        read: async (p: string) => { if (!files.has(p)) throw new Error('missing'); return files.get(p)!; },
        write: async (p: string, c: string) => { files.set(p, c); },
        rename: async (a: string, b: string) => { files.set(b, files.get(a) ?? ''); files.delete(a); },
        remove: async (p: string) => { files.delete(p); },
        stat: async () => ({ mtime: Date.now(), size: 1 }),
      },
      getAbstractFileByPath: (p: string) => index.get(p) ?? null,
      read: async (f: TFile) => files.get(f.path) ?? '',
      modify: async (f: TFile, c: string) => { files.set(f.path, c); },
      create: async (p: string, c: string) => {
        if (files.has(p)) throw new Error('File already exists');
        files.set(p, c); const f = tf(p); index.set(p, f); return f;
      },
      createFolder: async () => undefined,
      on: () => ({ unload: () => {} }),
    },
    metadataCache: { on: () => ({ unload: () => {} }), getFileCache: () => null },
    workspace: {
      on: () => ({ unload: () => {} }),
      onLayoutReady: (cb: () => void) => cb(),
      getLeavesOfType: vi.fn(() => []),
      revealLeaf: vi.fn(async () => undefined),
      getLeaf: vi.fn(() => ({ setViewState: vi.fn(async () => undefined) })),
      getActiveFile: vi.fn(() => noteFile),
      activeEditor: { editor: { getSelection: () => '选中文字' } },
      updateOptions: vi.fn(),
    },
  };
}

let app: ReturnType<typeof makeApp>;

function isSpy(fn: unknown): fn is ReturnType<typeof vi.fn> {
  return typeof fn === 'function' && 'mockClear' in fn;
}

beforeEach(() => {
  unloadReview();
  files.clear();
  index.clear();
  app = makeApp();
  index.set('notes/a.md', noteFile);
  setApp(app as never);
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, storagePath: STORAGE, reviewPanelMode: 'native' }));
  seed([item(), item({ id: 'c1', kind: 'card', filePath: 'reader:b:1', card: { key: 'reader:b:1', bookTitle: 'B', text: '划线', qa: { q: 'q', a: 'a', at: 1 } } })]);
  for (const v of Object.values(uiStub.UIManager.prototype)) if (isSpy(v)) v.mockClear();
  flowStub.openAddToReviewFlow.mockClear();
  wizardStub.openCardWizard.mockClear();
  confirmStub.confirmRemovePlan.mockReset();
  confirmStub.confirmRemovePlan.mockResolvedValue(false);
  embedStub.route = null;
});

describe('复习入口 · 初始化与门面', () => {
  it('ensureReview 幂等，并注册计划门面各方法', async () => {
    ensureReview(app as never);
    ensureReview(app as never);
    expect(dataManager).not.toBeNull();
    expect(uiManager).not.toBeNull();
    const api = getReviewPlanApi()!;
    expect(api.isReady()).toBe(true);
    expect(await api.hasNote('notes/a.md')).toBe(true);
    expect(await api.hasNote('missing.md')).toBe(false);
    expect((await api.statusOf(['notes/a.md', 'missing.md'])).length).toBe(2);
    expect((await api.quota()).used).toBe(2);
    const add = await api.addNote('notes/b.md');
    expect(add.added).toBe(false);
    const add2 = await api.addNote('notes/a.md');
    expect(add2.added).toBe(false);
    const batch = await api.addNotes(['notes/a.md', 'notes/a.md', 'notes/none.md']);
    expect(batch.exists).toBeGreaterThan(0);
    expect(batch.notFound).toBe(1);
    expect(await api.removeNote('notes/a.md')).toBe(true);
    expect(await api.removeNote('notes/a.md')).toBe(false);
    const cards = await api.addCards([{ key: 'reader:b:2', bookTitle: 'B', text: '新卡' }]);
    expect(cards.added).toBe(1);
    expect(await api.removeCard('reader:b:2')).toBe(true);
    expect(await api.removeCard('reader:b:2')).toBe(false);
    expect(await api.updateCard('reader:b:1', { comment: 'x' })).toBe(true);
  });

  it('卸载清理并把门面置空', () => {
    ensureReview(app as never);
    expect(getReviewPlanApi()).not.toBeNull();
    unloadReview();
    expect(getReviewPlanApi()).toBeNull();
    expect(dataManager).toBeNull();
    expect(uiManager).toBeNull();
  });
});

describe('复习入口 · 打开面板分支', () => {
  it('嵌入路由优先借道', async () => {
    const openReviewTab = vi.fn();
    embedStub.route = { openReviewTab };
    await openReviewPanel(app as never);
    expect(openReviewTab).toHaveBeenCalled();
  });

  it('浮层模式收起标签页并显示主面板', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, storagePath: STORAGE, reviewPanelMode: 'popup' }));
    const detach = vi.fn(async () => undefined);
    app.workspace.getLeavesOfType.mockReturnValue([{ detach }]);
    await openReviewPanel(app as never);
    expect(uiManager!.detachToBody).toHaveBeenCalled();
    expect(detach).toHaveBeenCalled();
    expect(uiManager!.showMain).toHaveBeenCalled();
  });

  it('原生页已有标签页时揭示；没有时新开；拿不到叶子退回浮层', async () => {
    const revealLeaf = vi.fn(async () => undefined);
    app.workspace.getLeavesOfType.mockReturnValue([{ revealLeaf }]);
    await openReviewPanel(app as never);
    expect(app.workspace.revealLeaf).toHaveBeenCalled();
    expect(revealLeaf).not.toHaveBeenCalled();

    app.workspace.getLeavesOfType.mockReturnValue([]);
    const setViewState = vi.fn(async () => undefined);
    app.workspace.getLeaf.mockReturnValue({ setViewState });
    await openReviewPanel(app as never);
    expect(setViewState).toHaveBeenCalled();

    app.workspace.getLeaf.mockReturnValue(null);
    await openReviewPanel(app as never);
    expect(uiManager!.showMain).toHaveBeenCalled();
  });

  it('报告/按书/管理器/做题入口都转交对应模块', async () => {
    await openReviewReport(app as never);
    expect(statsStub.showStatsModal).toHaveBeenCalled();
    await openReviewBooks(app as never);
    expect(uiManager!.openBooks).toHaveBeenCalled();
    await openReviewCardManager(app as never);
    expect(uiManager!.openManager).toHaveBeenCalled();
    openQuizPractice(app as never);
    expect(quizStub.openQuizPanel).toHaveBeenCalled();
  });
});

describe('复习入口 · 命令动作', () => {
  it('加当前笔记：无文件、非 md、正常交棒', async () => {
    app.workspace.getActiveFile.mockReturnValue(null);
    await reviewAddCurrent(app as never);
    app.workspace.getActiveFile.mockReturnValue(tf('x.txt'));
    await reviewAddCurrent(app as never);
    app.workspace.getActiveFile.mockReturnValue(noteFile);
    await reviewAddCurrent(app as never);
    expect(flowStub.openAddToReviewFlow).toHaveBeenCalledWith(app, { kind: 'note', path: 'notes/a.md' });
  });

  it('加选中内容：无文件、空选区、有选区', async () => {
    app.workspace.getActiveFile.mockReturnValue(null);
    await reviewAddSelection(app as never);
    app.workspace.getActiveFile.mockReturnValue(noteFile);
    app.workspace.activeEditor = { editor: { getSelection: () => '  ' } } as never;
    await reviewAddSelection(app as never);
    app.workspace.activeEditor = { editor: { getSelection: () => '文字' } } as never;
    await reviewAddSelection(app as never);
    expect(flowStub.openAddToReviewFlow).toHaveBeenCalled();
  });

  it('按路径加入：非 md、文件夹、笔记', async () => {
    await reviewAddPath(app as never, 'x.txt', false);
    await reviewAddPath(app as never, 'folder', true);
    await reviewAddPath(app as never, 'notes/a.md', false);
    expect(flowStub.openAddToReviewFlow).toHaveBeenCalledTimes(2);
  });

  it('移出复习：无文件、不在计划、确认取消、确认移除', async () => {
    app.workspace.getActiveFile.mockReturnValue(null);
    await reviewRemoveCurrent(app as never);
    app.workspace.getActiveFile.mockReturnValue(tf('notes/x.md'));
    await reviewRemoveCurrent(app as never);
    app.workspace.getActiveFile.mockReturnValue(noteFile);
    await reviewRemoveCurrent(app as never);
    expect((await dataManager!.loadItems())).toHaveLength(2);
    confirmStub.confirmRemovePlan.mockResolvedValue(true);
    await reviewRemoveCurrent(app as never);
    expect((await dataManager!.loadItems()).some((i) => i.filePath === 'notes/a.md')).toBe(false);
  });

  it('开始/逾期/标记都走 reviewApp', async () => {
    const jump = vi.spyOn(reviewApp, 'autoJumpOverdue').mockResolvedValue(undefined);
    await reviewJumpOverdue(app as never);
    await reviewStart(app as never);
    expect(jump).toHaveBeenCalledTimes(2);
    jump.mockRestore();

    app.workspace.getActiveFile.mockReturnValue(null);
    await reviewMarkDialog(app as never);
    app.workspace.getActiveFile.mockReturnValue(tf('notes/x.md'));
    await reviewMarkDialog(app as never);
    app.workspace.getActiveFile.mockReturnValue(noteFile);
    await reviewMarkDialog(app as never);
    expect(uiManager!.showDifficultyDialog).toHaveBeenCalled();

    app.workspace.getActiveFile.mockReturnValue(null);
    await reviewMarkRating(app as never, 'good');
    app.workspace.getActiveFile.mockReturnValue(tf('notes/x.md'));
    await reviewMarkRating(app as never, 'good');
    app.workspace.getActiveFile.mockReturnValue(noteFile);
    await reviewMarkRating(app as never, 'good');
  });
});

describe('复习入口 · 卡片内容与制卡流程', () => {
  it('fillCardContent 覆盖无数据层/缺卡/已有内容', async () => {
    expect(await fillCardContent('x')).toBe(false);
    ensureReview(app as never);
    expect(await fillCardContent('missing')).toBe(false);
    const ok = await fillCardContent('reader:b:1');
    expect(typeof ok).toBe('boolean');
  });

  it('生成与应用重新生成草稿', async () => {
    ensureReview(app as never);
    expect(await generateCardRegenerateDraft('missing')).toBeNull();
    const d = await generateCardRegenerateDraft('reader:b:1', 'plain');
    expect(d!.reused).toBe(true);
    const onGenerate = vi.fn();
    const flash = await generateCardRegenerateDraft('reader:b:1', 'flashcard', onGenerate);
    expect(onGenerate).toHaveBeenCalled();
    expect(await applyCardRegenerateDraft({
      card: { key: 'reader:b:1', bookTitle: 'B', text: '划线' },
      mode: 'flashcard',
      draft: { mode: 'flashcard', qa: { q: 'q', a: 'a', at: 1 } },
      reused: true,
    })).toBe(true);
    if (flash) expect(await applyCardRegenerateDraft({ ...flash, mode: 'context' })).toBeTypeOf('boolean');
  });

  it('openCardWizardForRegen 覆盖按来源更新、模型失败兜底与写回', async () => {
    ensureReview(app as never);
    dataManager!.updateCard = vi.fn(async () => true);
    openCardWizardForRegen(app as never, { key: 'reader:b:1', bookTitle: 'B', text: '旧', qa: { q: 'q', a: 'a', at: 1 } } as never, {
      update: { text: '新正文' },
      after: vi.fn(),
    });
    const opts = wizardStub.openCardWizard.mock.calls.at(-1)![2] as never as {
      target: { generate: (m: string) => Promise<unknown>; apply: (e: unknown) => Promise<boolean> };
    };
    expect(await opts.target.generate('cloze')).toBeTruthy();
    expect(await opts.target.apply({ draft: { mode: 'cloze', cloze: { text: '正文', blanks: ['正'], at: 1 } }, reused: false })).toBe(true);
    const flash = await opts.target.generate('flashcard');
    expect(flash).toBeTruthy();
  });

  it('openCardWizardForRegen 无 update 时按 textOverride 写回', async () => {
    ensureReview(app as never);
    const update = vi.spyOn(dataManager!, 'updateCard').mockResolvedValue(true);
    openCardWizardForRegen(app as never, { key: 'reader:b:1', bookTitle: 'B', text: '旧', qa: { q: 'q', a: 'a', at: 1 } } as never, {
      textOverride: '改过',
    });
    const opts = wizardStub.openCardWizard.mock.calls.at(-1)![2] as never as {
      target: { generate: (m: string) => Promise<unknown>; apply: (e: unknown) => Promise<boolean> };
    };
    await opts.target.generate('plain');
    await opts.target.apply({ draft: { mode: 'plain' }, reused: true });
    expect(update).toHaveBeenCalled();
    update.mockRestore();
  });

  it('openCardWizardForEdit 覆盖四种方式与保存分支', async () => {
    ensureReview(app as never);
    const dm = dataManager!;
    const update = vi.spyOn(dm, 'updateCard').mockResolvedValue(true);
    for (const [mode, key] of [['flashcard', 'k1'], ['cloze', 'k2'], ['quiz', 'k3'], ['plain', 'k4']] as const) {
      await openCardWizardForEdit(app as never, {
        key, bookTitle: 'B', text: '正文', mode,
        qa: { q: 'q', a: 'a', at: 1 }, cloze: { text: '正文', blanks: ['正'], at: 1 },
      } as never, { after: vi.fn() });
      expect(wizardStub.openCardWizard).toHaveBeenCalled();
    }
    const opts = wizardStub.openCardWizard.mock.calls.at(-1)![2] as never as {
      edit: { generate: (m: string) => Promise<unknown>; apply: (d: unknown, s: unknown) => Promise<boolean> };
    };
    expect(await opts.edit.generate('plain')).toEqual({ mode: 'plain' });
    expect(typeof (await opts.edit.generate('flashcard'))).toBe('object');
    expect(await opts.edit.apply({ mode: 'flashcard', qa: { q: 'q' } }, {})).toBe(true);
    expect(await opts.edit.apply({ mode: 'cloze', cloze: { text: 'x', blanks: [] } }, {})).toBe(false);
    expect(await opts.edit.apply({ mode: 'cloze', cloze: { text: 'x', blanks: ['x'] } }, {})).toBe(true);
    expect(await opts.edit.apply({ mode: 'quiz', questions: [] }, {})).toBe(false);
    expect(await opts.edit.apply({ mode: 'quiz', questions: [{ question: 'q', options: ['a'], correctIndices: [0] }] }, {})).toBe(true);
    expect(await opts.edit.apply({ mode: 'plain' }, {})).toBe(true);
    update.mockRestore();
  });

  it('openCardWizardForAdd 把三件事接到门面', () => {
    ensureReview(app as never);
    openCardWizardForAdd(app as never, { sources: [] } as never);
    expect(wizardStub.openCardWizard).toHaveBeenCalled();
    const deps = wizardStub.openCardWizard.mock.calls.at(-1)![1] as { addCards: () => Promise<unknown> };
    expect(deps.addCards).toBeTypeOf('function');
  });
});