// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a), notifyActionError: vi.fn() }));
vi.mock('../src/data/entitlement', () => ({
  QuotaExceededError: class QuotaExceededError extends Error {},
}));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: any) => {
    const popup = document.createElement('div');
    popup.appendChild(o.content);
    document.body.appendChild(popup);
    const m = { popup, close: vi.fn(() => { popup.remove(); o.onClose?.(); }) };
    return m;
  },
}));
const discard = vi.fn((cb: () => void) => cb());
vi.mock('../src/core/flow-dialog', () => ({ confirmDiscard: (cb: () => void) => discard(cb) }));
const wizard = vi.fn();
vi.mock('../src/review/card-wizard', () => ({ openCardWizard: (...a: unknown[]) => wizard(...a) }));
vi.mock('../src/review/source-pick-ui', () => ({ openSourcePicker: vi.fn() }));
const unlock = vi.fn();
vi.mock('../src/review/ui/unlock-dialog', () => ({ openQuotaUpgradeDialog: () => unlock() }));
const createCard = vi.fn();
vi.mock('../src/review/create-card-ui', () => ({
  openCreateCardPanel: (_app: unknown, deps: any) => {
    createCard(deps);
    deps.deliver([{ key: 'text:1', bookTitle: '文字', text: '内容' }], { focusKey: 'text:1' });
  },
}));
const api = { addCards: vi.fn(), statusOf: vi.fn(async () => []), quota: vi.fn() };
vi.mock('../src/review/reader-api', () => ({ getReviewPlanApi: () => api }));

import { openAddToReviewFlow, pickFolderNotes } from '../src/review/add-flow';
import { QuotaExceededError } from '../src/data/entitlement';

const files: Record<string, { path: string; extension: string; basename: string; text: string }> = {};
const app = {
  vault: {
    getAbstractFileByPath: (p: string) => files[p] ?? null,
    cachedRead: async (f: any) => f.text,
    getFiles: () => Object.values(files),
  },
} as never;

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20));
  await Promise.resolve();
};

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  wizard.mockReset();
  unlock.mockReset();
  createCard.mockReset();
  api.addCards.mockReset();
  api.statusOf.mockReset().mockResolvedValue([]);
  discard.mockClear();
  for (const k of Object.keys(files)) delete files[k];
  files['notes/a.md'] = { path: 'notes/a.md', extension: 'md', basename: 'a', text: '正文内容' };
  files['notes/b.md'] = { path: 'notes/b.md', extension: 'md', basename: 'b', text: '' };
  files['notes/c.txt'] = { path: 'notes/c.txt', extension: 'txt', basename: 'c', text: 'x' };
});

describe('加入复习 · 路径分流', () => {
  it('单篇笔记读正文后交给制卡窗口', async () => {
    await openAddToReviewFlow(app, { kind: 'note', path: 'notes/a.md' });
    await flush();
    expect(wizard).toHaveBeenCalled();
    const opts = wizard.mock.calls[0][2];
    expect(opts.sources[0].text).toBe('正文内容');
    opts.onAdded({ added: 1 });
    await flush();
  });

  it('已有计划 / 空笔记 / 非 md 都给出原因', async () => {
    api.statusOf.mockResolvedValue([{ path: 'notes/a.md', planned: true }]);
    await openAddToReviewFlow(app, { kind: 'notes', paths: ['notes/a.md', 'notes/b.md', 'notes/c.txt', 'missing.md', 'notes/a.md'] });
    await flush();
    expect(wizard).not.toHaveBeenCalled();
    expect(noticeFn).toHaveBeenCalled();
  });

  it('选段：空文本提示，正常文本交付', async () => {
    await openAddToReviewFlow(app, { kind: 'selection', path: 'notes/a.md', title: '', text: '  ' });
    expect(noticeFn).toHaveBeenCalled();
    await openAddToReviewFlow(app, { kind: 'selection', path: 'notes/a.md', title: '', text: '选中' });
    await flush();
    expect(wizard.mock.calls[0][2].sources[0].bookTitle).toBe('a.md');
  });

  it('阅读器与文字入口转到各自面板', async () => {
    await openAddToReviewFlow(app, { kind: 'reader', bookId: 'b1' });
    await openAddToReviewFlow(app, { kind: 'text' });
    await flush();
    expect(createCard).toHaveBeenCalled();
    expect(wizard).toHaveBeenCalled();
  });

  it('模块未就绪时提示', async () => {
    const mod = await import('../src/review/reader-api');
    const spy = vi.spyOn(mod, 'getReviewPlanApi').mockReturnValue(null);
    await openAddToReviewFlow(app, { kind: 'selection', path: 'notes/a.md', title: '', text: '选中' });
    expect(noticeFn).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('额度超限打开升级窗，其它错误交给统一处理', async () => {
    api.addCards.mockImplementation(() => { throw new QuotaExceededError('q'); });
    await openAddToReviewFlow(app, { kind: 'selection', path: 'notes/a.md', title: '', text: '选中' });
    await flush();
    // deliver 只构造回调，不触发 addCards；直接调用 onAdded 之外的异常路径用 folder 触发
    const badApp = { vault: { getFiles: () => { throw new QuotaExceededError('q'); } } } as never;
    await openAddToReviewFlow(badApp, { kind: 'folder', path: 'notes' });
    expect(unlock).toHaveBeenCalled();
  });
});

describe('加入复习 · 文件夹', () => {
  it('空文件夹与全部已加入', async () => {
    await openAddToReviewFlow(app, { kind: 'folder', path: 'none' });
    expect(noticeFn).toHaveBeenCalled();
    api.statusOf.mockResolvedValue([
      { path: 'notes/a.md', planned: true },
      { path: 'notes/b.md', planned: true },
    ]);
    await openAddToReviewFlow(app, { kind: 'folder', path: 'notes' });
    expect(noticeFn).toHaveBeenCalled();
  });

  it('勾选后批量加入；取消返回取消', async () => {
    const p = pickFolderNotes('notes', ['notes/a.md', 'notes/b.md'], new Set(['notes/b.md']));
    await flush();
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('.bzrv-folder-add-row input'));
    expect(boxes[1].disabled).toBe(true);
    boxes[0].checked = false;
    boxes[0].onchange?.(new Event('change'));
    const ok = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-folder-add-actions button')).find((b) => b.textContent?.includes('加入'))!;
    (ok as any).onclick?.(new MouseEvent('click'));
    ok.click();
    expect(await p).toEqual([]);
  });

  it('全选开关与取消按钮', async () => {
    const p = pickFolderNotes('notes', ['notes/a.md', 'notes/b.md']);
    await flush();
    const all = document.querySelector<HTMLInputElement>('.bzrv-folder-add-tools input')!;
    all.checked = false;
    all.onchange?.(new Event('change'));
    expect(document.querySelector<HTMLElement>('.bzrv-folder-add-count')?.textContent).toContain('0');
    all.checked = true;
    all.onchange?.(new Event('change'));
    const cancel = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-folder-add-actions button')).find((b) => b.textContent?.includes('取消'))!;
    cancel.click();
    expect(await p).toBeNull();
  });

  it('没有可选项时全选禁用', async () => {
    const p = pickFolderNotes('notes', ['notes/a.md'], new Set(['notes/a.md']));
    await flush();
    const all = document.querySelector<HTMLInputElement>('.bzrv-folder-add-tools input')!;
    expect(all.disabled).toBe(true);
    const cancel = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-folder-add-actions button')).find((b) => b.textContent?.includes('取消'))!;
    cancel.click();
    expect(await p).toBeNull();
  });
});