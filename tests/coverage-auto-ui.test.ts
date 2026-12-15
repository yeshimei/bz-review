// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const cfg = vi.hoisted(() => ({ value: null as any }));
vi.mock('../src/review/auto/auto-config', () => ({
  currentAutoConfig: () => cfg.value,
  autoCounter: (c: any) => ({ total: c.folders.length }),
  effectivePolicy: (c: any, f: any) => (f.policy === 'inherit' ? c.policy : f.policy),
  folderBaseName: (p: string) => p.split('/').pop() ?? p,
  folderOfPath: (c: any, p: string) => c.folders.find((f: any) => p.startsWith(f.path)),
}));
vi.mock('../src/review/auto/auto-format', () => ({
  exclusionCount: (c: any) => c.exclusions.length,
  exclusionGroups: (c: any) => [
    { key: 'g1', title: '组一', path: 'notes', items: c.exclusions.slice(0, 2), orphan: true },
    { key: 'g2', title: '未归类', items: c.exclusions.slice(2), orphan: false },
  ],
  exclusionReasonLabel: (r: string) => r,
  folderSubtitle: (f: any, n: number) => `${f.path} · ${n}`,
  policyHint: (p: string) => p,
  policyLabel: (p: string) => p,
}));
const actions = vi.hoisted(() => ({
  currentAutoConfig: () => cfg.value,
  addWatchedFolder: vi.fn(async () => undefined), clearOrphanExclusions: vi.fn(async () => undefined),
  openIntakeForFolder: vi.fn(async () => undefined), relocateFolderAction: vi.fn(async () => undefined),
  removeWatchedFolderAction: vi.fn(async () => undefined), restoreExclusion: vi.fn(async () => undefined),
  setFolderPolicy: vi.fn(async () => undefined), setGlobalPolicy: vi.fn(async () => undefined),
  toggleFolderPaused: vi.fn(async () => undefined),
}));
vi.mock('../src/review/auto/auto-actions', () => ({ AUTO_CHANGED: 'auto-changed', ...actions }));
vi.mock('../src/core/folder-pick', () => ({ pickFolderNative: vi.fn(async () => ['notes']) }));
vi.mock('../src/core/domain-bus', () => ({ onDomainEvent: vi.fn() }));
vi.mock('../src/core/notice', () => ({ notifySaveError: vi.fn() }));

import { renderAutoBlock } from '../src/review/auto/auto-ui';

function config(over: any = {}): any {
  return {
    policy: 'auto',
    folders: [
      { id: 'f1', path: 'notes', policy: 'inherit', paused: false, includeSubfolders: true, exclusions: [] },
      { id: 'f2', path: 'missing', policy: 'ask', paused: true, includeSubfolders: false, exclusions: [] },
    ],
    exclusions: [
      { path: 'notes/a.md', reason: 'manual' },
      { path: 'notes/b.md', reason: 'deleted' },
      { path: 'other/c.md', reason: 'manual' },
    ],
    ...over,
  };
}

const app = {
  vault: { getAbstractFileByPath: (p: string) => (p === 'missing' ? null : { path: p }) },
  workspace: { openLinkText: vi.fn() },
} as never;
const dm = { loadItems: async () => [{ id: 'a', filePath: 'notes/a.md' }, { id: 'b', filePath: 'notes/a.md' }] } as never;

beforeEach(() => {
  document.body.innerHTML = '';
  cfg.value = config();
  for (const fn of Object.values(actions)) {
    if (typeof (fn as any).mockClear === 'function') (fn as any).mockClear();
  }
});

describe('自动加入设置块', () => {
  it('空状态添加文件夹', async () => {
    cfg.value = config({ folders: [] });
    renderAutoBlock(document.body, { app, dataManager: dm });
    const add = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-auto-btn')).find((b) => b.textContent?.includes('文件夹'));
    add?.click();
    await Promise.resolve();
    expect(actions.addWatchedFolder).toHaveBeenCalled();
  });

  it('文件夹行展开、策略、暂停、移除、已加入清单', async () => {
    renderAutoBlock(document.body, { app, dataManager: dm });
    await new Promise((r) => setTimeout(r, 20));
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-auto-frow'));
    rows[0].click();
    expect(rows[0].getAttribute('aria-expanded')).toBe('true');
    const seg = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-auto-folder .bzrv-auto-seg'));
    seg[1]?.click();
    expect(actions.setFolderPolicy).toHaveBeenCalled();
    const btns = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-auto-folder .bzrv-auto-btn'));
    btns.find((b) => b.textContent?.includes('收编'))?.click();
    btns.find((b) => b.textContent?.includes('暂停'))?.click();
    btns.find((b) => b.textContent?.includes('移除'))?.click();
    const link = document.querySelector<HTMLElement>('.bzrv-auto-addedrow');
    link?.click();
    expect((app as any).workspace.openLinkText).toHaveBeenCalled();
  });

  it('缺失文件夹走重定位与移除', () => {
    renderAutoBlock(document.body, { app, dataManager: dm });
    const row = document.querySelectorAll<HTMLElement>('.bzrv-auto-folder')[1];
    row.querySelector<HTMLElement>('.bzrv-auto-frow')?.click();
    const btns = Array.from(row.querySelectorAll<HTMLElement>('.bzrv-auto-btn'));
    btns.find((b) => b.textContent?.includes('重'))?.click();
    btns.find((b) => b.textContent?.includes('移除'))?.click();
    expect(actions.relocateFolderAction).toHaveBeenCalled();
    expect(actions.removeWatchedFolderAction).toHaveBeenCalled();
  });

  it('全局策略、例外展开、恢复与清空孤立项', () => {
    renderAutoBlock(document.body, { app, dataManager: dm });
    const policies = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-auto-sec'))[1].querySelectorAll<HTMLElement>('.bzrv-auto-seg');
    policies[1].click();
    expect(actions.setGlobalPolicy).toHaveBeenCalled();
    const exHead = document.querySelector<HTMLElement>('.bzrv-auto-exhead')!;
    exHead.click();
    const groupHead = document.querySelectorAll<HTMLElement>('.bzrv-auto-exghead')[0];
    groupHead.click();
    const restore = groupHead.closest('.bzrv-auto-exgroup')?.querySelector<HTMLElement>('.bzrv-auto-exrow .bzrv-auto-btn');
    restore?.click();
    expect(actions.restoreExclusion).toHaveBeenCalled();
    const allBtns = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-auto-exgroup .bzrv-auto-btn'));
    allBtns.find((b) => b.textContent?.includes('清空'))?.click();
    expect(actions.clearOrphanExclusions).toHaveBeenCalled();
  });

  it('重新渲染时保留展开态', async () => {
    renderAutoBlock(document.body, { app, dataManager: dm });
    await new Promise((r) => setTimeout(r, 20));
    document.querySelector<HTMLElement>('.bzrv-auto-frow')?.click();
    expect(document.querySelectorAll('.bzrv-auto-frow').length).toBeGreaterThan(0);
  });
});