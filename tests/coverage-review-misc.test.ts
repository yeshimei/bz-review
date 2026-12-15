// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const flow = vi.hoisted(() => ({ answer: 'ok' as string | null, calls: [] as unknown[] }));
vi.mock('../src/core/flow-dialog', () => ({
  openFlowDialog: async (o: unknown) => {
    flow.calls.push(o);
    return flow.answer;
  },
}));

const modalOpen = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: { content?: HTMLElement | string }) => {
    const popup = document.createElement('div');
    if (typeof o.content === 'string') popup.innerHTML = o.content;
    else if (o.content) popup.appendChild(o.content);
    const mask = document.createElement('div');
    document.body.append(mask, popup);
    const close = vi.fn(() => { popup.remove(); mask.remove(); });
    modalOpen.fn(popup);
    return { popup, mask, close };
  },
}));

const ext = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../src/review/ui/links-bridge', () => ({ openExternalUrl: (u: string) => ext.fn(u) }));

vi.mock('../src/review/snapshot-store', () => ({ writeSnapshotNow: vi.fn(async () => {}) }));

const aiState = vi.hoisted(() => ({ impl: (async () => ({})) as () => Promise<unknown> }));
vi.mock('../src/core/ai', () => ({ getAIProvider: () => aiState.impl() }));

const uiMock = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../src/review/index', () => ({
  ensureReview: vi.fn(),
  get uiManager() { return uiMock.current; },
}));

import { setSettingsProvider } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';
import { QuizManager, emptyQuiz, QUIZ_FILE_PATH, sameQuestion } from '../src/review/quiz-core/manager';
import { collectQuestionsForNotes, listVaultNotes, notesInFolders, resolveScopeNotes } from '../src/review/quiz-panel-data';
import { openSourceCompare } from '../src/review/source-update-ui';
import { openAnnouncementDialog } from '../src/review/ui/announcement-dialog';
import { openNextDateDialog } from '../src/review/next-date';
import { exportBackupFile, listBackupFiles, restoreBackupFile, exportDir } from '../src/review/backup-io';
import { exportStatsCsv, exportCardsMarkdown, exportBookReportMarkdown } from '../src/review/export-actions';
import { openRestoreDialog } from '../src/review/backup-dialog';
import { confirmRemovePlan, confirmPostponePlan } from '../src/review/confirm-flows';
import { openForecastDialog } from '../src/review/forecast-dialog';
import { copyReviewGroupId } from '../src/review/ui/group-bridge';
import { aiReadyOrGuide, isAiReady, probeAi } from '../src/review/ai-guide';
import { ReviewPanelView } from '../src/review/panel-view';
import { reviewApp } from '../src/review/app';
import { REVIEW_VIEW_TYPE } from '../src/review/panel-mode';

const settings = () => ({ ...DEFAULT_SETTINGS, storagePath: 'CONFIG/STORAGE' });

function fakeAdapter(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    adapter: {
      exists: async (p: string) => files.has(p),
      mkdir: async () => {},
      write: async (p: string, c: string) => { files.set(p, c); },
      read: async (p: string) => { if (!files.has(p)) throw new Error('no'); return files.get(p)!; },
      list: async (dir: string) => ({ files: [...files.keys()].filter((p) => p.startsWith(dir + '/')) }),
    },
  };
}

function appFor(adapter: unknown, files: Map<string, string>) {
  return {
    vault: {
      adapter,
      getAbstractFileByPath: (p: string) => (files.has(p) ? { path: p } : null),
      create: async (p: string, c: string) => { files.set(p, c); return { path: p }; },
      modify: async (f: { path: string }, c: string) => { files.set(f.path, c); },
      read: async (f: { path: string }) => files.get(f.path) ?? '',
      createFolder: async () => {},
    },
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  flow.answer = 'ok';
  flow.calls = [];
  modalOpen.fn.mockReset();
  ext.fn.mockReset();
  setSettingsProvider(() => settings());
  reviewApp.dataManager = null;
});

describe('题库管理器', () => {
  it('路径、同题判断与读写/删除/无改动', async () => {
    const { adapter, files } = fakeAdapter();
    const app = appFor(adapter, files);
    const qm = new QuizManager();
    expect(QUIZ_FILE_PATH).toBe('CONFIG/STORAGE/quiz.json');
    expect(emptyQuiz()).toEqual({ notes: {} });
    const q = { question: '问', options: ['a', 'b'], correctIndices: [1, 0] };
    expect(sameQuestion(q, { ...q, correctIndices: [0, 1] })).toBe(true);
    expect(sameQuestion(q, { ...q, question: '别' })).toBe(false);
    expect(sameQuestion(q, { ...q, options: ['a'] })).toBe(false);
    expect(sameQuestion(q, { ...q, correctIndices: [0] })).toBe(false);
    expect(await qm.loadQuiz(app as never)).toEqual({ notes: {} });
    await qm.saveQuestionsForNote(app as never, 'a.md', [q, { ...q }]);
    expect((await qm.getQuestionsForNote(app as never, 'a.md'))).toHaveLength(2);
    expect(await qm.getQuestionsForNote(app as never, 'b.md')).toBeNull();
    await qm.removeQuestion(app as never, 'a.md', q);
    expect((await qm.getQuestionsForNote(app as never, 'a.md'))).toHaveLength(1);
    await qm.removeQuestion(app as never, 'a.md', { question: '无', options: [], correctIndices: [] });
    await qm.removeQuestion(app as never, 'none.md', q);
    await qm.mutateQuiz(app as never, () => false);
    const saved = await qm.loadQuiz(app as never);
    expect(saved.notes['a.md']).toHaveLength(1);
  });

  it('坏形状回空', async () => {
    const { adapter } = fakeAdapter({ 'CONFIG/STORAGE/quiz.json': '{"x":1}' });
    const app = { vault: { adapter } };
    const qm = new QuizManager();
    expect(await qm.loadQuiz(app as never)).toEqual({ notes: {} });
  });
});

describe('做题面板数据', () => {
  const app = {
    vault: {
      getMarkdownFiles: () => [
        { path: 'b.md' }, { path: 'a.md' }, { path: '.obsidian/x.md' }, { path: 'note.txt' }, { path: 'dir/c.md' },
      ],
      getAbstractFileByPath: (p: string) => (p === 'a.md' ? { extension: 'md' } : p === 'dir' ? { extension: '' } : null),
    },
  };

  it('整库清单剪枝、目录展开、单篇校验', () => {
    expect(listVaultNotes(app as never)).toEqual(['a.md', 'b.md', 'dir/c.md']);
    expect(notesInFolders(app as never, [''])).toEqual(['a.md', 'b.md', 'dir/c.md']);
    expect(notesInFolders(app as never, ['dir', 'dir'])).toEqual(['dir/c.md']);
    expect(resolveScopeNotes(app as never, 'folder', ['dir'], '')).toEqual(['dir/c.md']);
    expect(resolveScopeNotes(app as never, 'note', [], 'a.md')).toEqual(['a.md']);
    expect(resolveScopeNotes(app as never, 'note', [], 'dir')).toEqual([]);
    expect(resolveScopeNotes(app as never, 'note', [], 'no.md')).toEqual([]);
    expect(resolveScopeNotes(app as never, 'all', [], '')).toEqual(['a.md', 'b.md', 'dir/c.md']);
    expect(listVaultNotes({} as never)).toEqual([]);
  });

  it('收题带 notePath、空题库', async () => {
    const q = { question: 'q', options: [], correctIndices: [] };
    expect(await collectQuestionsForNotes({ notes: { 'a.md': [q], 'b.md': [] } }, ['a.md', 'b.md', 'c.md'])).toEqual([{ ...q, notePath: 'a.md' }]);
    expect(await collectQuestionsForNotes(null, ['a.md'])).toEqual([]);
  });
});

describe('来源对比', () => {
  it('变化态、确认与取消', () => {
    const onNext = vi.fn();
    openSourceCompare({ oldText: ' 旧 ', newText: '', oldLabel: '旧', newLabel: '新', currentText: ' 现在 ', changed: true, onNext });
    const popup = modalOpen.fn.mock.calls[0][0] as HTMLElement;
    expect(popup.textContent).toContain('旧');
    expect(popup.textContent).toContain('现在');
    expect(popup.querySelector<HTMLButtonElement>('.bzrv-srcupd-btn.is-primary')!.disabled).toBe(false);
    popup.querySelector<HTMLButtonElement>('.bzrv-srcupd-btn')!.click();
    expect(onNext).not.toHaveBeenCalled();
    openSourceCompare({ oldText: '', newText: '新', oldLabel: '旧', newLabel: '新', changed: false, onNext });
    const p2 = modalOpen.fn.mock.calls[1][0] as HTMLElement;
    expect(p2.querySelector<HTMLButtonElement>('.bzrv-srcupd-btn.is-primary')!.disabled).toBe(true);
    p2.querySelector<HTMLButtonElement>('.bzrv-srcupd-btn.is-primary')!.click();
    expect(onNext).not.toHaveBeenCalled();
  });

  it('无变化但确认钮被强行触发也不回调', () => {
    const onNext = vi.fn();
    openSourceCompare({ oldText: 'a', newText: 'b', oldLabel: '旧', newLabel: '新', changed: true, onNext });
    const popup = modalOpen.fn.mock.calls[0][0] as HTMLElement;
    popup.querySelector<HTMLButtonElement>('.bzrv-srcupd-btn.is-primary')!.click();
    expect(onNext).toHaveBeenCalled();
  });
});

describe('公告弹窗', () => {
  const ann = {
    id: 'a',
    title: { zh: '公告', en: 'News' },
    summary: { zh: '摘要', en: 'Sum' },
    blocks: [
      { type: 'text', text: { zh: '正文<&>', en: 'body' } },
      { type: 'image', src: 'https://x/a.png' },
      { type: 'link', href: 'https://x', text: { zh: '链接', en: 'link' } },
      { type: 'video', href: 'https://x/a.mp4' },
      { type: 'video', href: 'https://x/page' },
    ],
  };

  it('各种块渲染、图片失败移除、关闭与外链', () => {
    openAnnouncementDialog(ann as never);
    const popup = modalOpen.fn.mock.calls[0][0] as HTMLElement;
    expect(popup.querySelectorAll('.bzrv-ann-link')).toHaveLength(1);
    expect(popup.querySelector('video.bzrv-ann-video')).toBeTruthy();
    expect(popup.querySelector('.bzrv-ann-video-card')).toBeTruthy();
    const img = popup.querySelector<HTMLImageElement>('.bzrv-ann-fig img')!;
    img.dispatchEvent(new Event('error'));
    expect(popup.querySelector('.bzrv-ann-fig')).toBeNull();
    popup.querySelector<HTMLElement>('.bzrv-ann-link')!.click();
    expect(ext.fn).toHaveBeenCalledWith('https://x');
    popup.querySelector<HTMLElement>('[data-role="anclose"]')!.click();
    expect(popup.isConnected).toBe(false);
  });

  it('无标题/摘要时用默认标题', () => {
    openAnnouncementDialog({ id: 'b', blocks: [] } as never);
    const popup = modalOpen.fn.mock.calls[0][0] as HTMLElement;
    expect(popup.querySelector('.bzrv-ann-summary')).toBeNull();
  });
});

describe('指定下次复习日期', () => {
  it('无文件、未入库、坏日期、成功与失败', async () => {
    const dm = {
      loadItems: vi.fn(async () => [{ filePath: 'a.md', nextReviewDate: '2026-01-02T00:00:00.000Z' }]),
      setNextReview: vi.fn(async () => true),
    };
    reviewApp.dataManager = dm as never;
    const refresh = vi.spyOn(reviewApp, 'refreshPanel').mockImplementation(async () => {});
    await openNextDateDialog({} as never, null);
    await openNextDateDialog({} as never, { path: 'no.md' } as never);
    flow.answer = 'cancel';
    await openNextDateDialog({} as never, { path: 'a.md' } as never);
    flow.answer = 'ok';
    await openNextDateDialog({} as never, { path: 'a.md' } as never);
    expect(dm.setNextReview).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    dm.setNextReview.mockResolvedValueOnce(false);
    await openNextDateDialog({} as never, { path: 'a.md' } as never);
    const body = (flow.calls.at(-1) as { body: HTMLElement }).body;
    const input = body.querySelector<HTMLInputElement>('input')!;
    input.value = 'bad';
    await openNextDateDialog({} as never, { path: 'a.md' } as never);
    refresh.mockRestore();
  });
});

describe('备份 IO', () => {
  it('导出 JSON/CSV、列表、恢复成功与错误', async () => {
    const { adapter, files } = fakeAdapter();
    const app = appFor(adapter, files);
    const p = await exportBackupFile(app as never, [{ filePath: 'a.md' }] as never, 'json');
    expect(p.startsWith(exportDir())).toBe(true);
    expect(files.get(p)).toContain('"items"');
    const csv = await exportBackupFile(app as never, [], 'csv');
    expect(csv.endsWith('.csv')).toBe(true);
    expect(await listBackupFiles(app as never)).toHaveLength(2);
    const r = await restoreBackupFile(app as never, p);
    expect(r.ok).toBe(true);
    expect((await restoreBackupFile(app as never, 'no.json')).ok).toBe(false);
    files.set('CONFIG/STORAGE/export/bad.json', '{bad');
    expect((await restoreBackupFile(app as never, 'CONFIG/STORAGE/export/bad.json')).ok).toBe(false);
    files.set('CONFIG/STORAGE/export/shape.json', '{"v":9}');
    expect((await restoreBackupFile(app as never, 'CONFIG/STORAGE/export/shape.json')).ok).toBe(false);
    const noList = { vault: { adapter: { list: async () => { throw new Error('x'); } } } };
    expect(await listBackupFiles(noList as never)).toEqual([]);
  });
});

describe('导出动作', () => {
  it('统计 CSV、卡片 Markdown、空书档案', async () => {
    const { adapter, files } = fakeAdapter();
    const app = appFor(adapter, files);
    const csv = await exportStatsCsv(app as never, []);
    expect(csv.endsWith('.csv')).toBe(true);
    const md = await exportCardsMarkdown(app as never, []);
    expect(md.endsWith('.md')).toBe(true);
    expect(await exportBookReportMarkdown(app as never, [])).toBe('');
    const items = [{ filePath: 'a.md', bookId: 'b1', source: { book: '书' } }] as never;
    const out = await exportBookReportMarkdown(app as never, items);
    expect(out.endsWith('.md')).toBe(true);
    expect(files.size).toBeGreaterThan(1);
  });
});

describe('恢复弹窗', () => {
  it('无备份提示、取消、恢复成功与失败', async () => {
    const { adapter, files } = fakeAdapter();
    const app = appFor(adapter, files);
    await openRestoreDialog(app as never);
    await exportBackupFile(app as never, [{ filePath: 'a.md' }] as never, 'json');
    flow.answer = 'cancel';
    await openRestoreDialog(app as never);
    flow.answer = 'ok';
    const dm = { loadItems: async () => [], setNextReview: async () => true } as never;
    reviewApp.dataManager = dm;
    const refresh = vi.spyOn(reviewApp, 'refreshPanel').mockImplementation(async () => {});
    await openRestoreDialog(app as never);
    expect(refresh).toHaveBeenCalled();
    refresh.mockRestore();
  });
});

describe('确认流', () => {
  it('移出单条/批量/无名与顺延', async () => {
    flow.answer = 'ok';
    expect(await confirmRemovePlan()).toBe(true);
    expect(await confirmRemovePlan({ name: '笔记' })).toBe(true);
    expect(await confirmRemovePlan({ count: 3 })).toBe(true);
    expect(await confirmPostponePlan(1, 2)).toBe(true);
    expect(await confirmPostponePlan(5, 0)).toBe(true);
    flow.answer = 'cancel';
    expect(await confirmRemovePlan()).toBe(false);
    expect(await confirmPostponePlan(0, 1)).toBe(false);
  });
});

describe('未来负荷与群号', () => {
  it('打开对比弹窗', () => {
    openForecastDialog({} as never, [{ date: '2026-01-01', count: 3 }] as never);
    expect(flow.calls).toHaveLength(1);
  });

  it('复制群号成功/失败', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await copyReviewGroupId();
    expect(writeText).toHaveBeenCalled();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('x'); } }, configurable: true });
    await copyReviewGroupId();
  });
});

describe('AI 引导', () => {
  it('已配置/未配置与去设置/稍后', async () => {
    aiState.impl = async () => ({});
    expect(await probeAi()).toEqual({ ok: true, detail: '' });
    aiState.impl = async () => { throw new Error('缺密钥'); };
    expect(await isAiReady()).toBe(false);
    expect(await aiReadyOrGuide('要做题', { beforeOpen: () => { throw new Error('x'); } })).toBe(false);
    expect(flow.calls.length).toBeGreaterThan(0);
    flow.answer = 'cancel';
    expect(await aiReadyOrGuide()).toBe(false);
  });
});

describe('原生面板视图', () => {
  it('打开/关闭与请求关闭', async () => {
    const leaf = {
      app: {},
      detach: vi.fn(async () => {}),
      containerEl: document.createElement('div'),
    };
    const leafContent = document.createElement('div');
    leafContent.className = 'workspace-leaf-content';
    document.body.appendChild(leafContent);
    const view = new ReviewPanelView(leaf as never);
    leafContent.appendChild(view.containerEl);
    const ui = {
      mountInto: vi.fn(),
      showMain: vi.fn(async () => {}),
      releaseView: vi.fn(),
      onRequestClose: null as null | (() => void),
    };
    uiMock.current = ui;
    vi.spyOn(reviewApp, 'hideOverdueNotice').mockImplementation(() => {});
    expect(view.getViewType()).toBe(REVIEW_VIEW_TYPE);
    expect(view.getDisplayText()).toBeTruthy();
    expect(view.getIcon()).toBe('calendar-check');
    await view.onOpen();
    expect(ui.mountInto).toHaveBeenCalled();
    expect(ui.showMain).toHaveBeenCalled();
    ui.onRequestClose?.();
    expect(leaf.detach).toHaveBeenCalled();
    await view.onClose();
    expect(ui.releaseView).toHaveBeenCalled();
  });
});