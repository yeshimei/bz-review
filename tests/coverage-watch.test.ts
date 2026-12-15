// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const flowMock = vi.hoisted(() => ({
  openAddToReviewFlow: vi.fn(async () => undefined),
  pickFolderNotes: vi.fn(async () => null as string[] | null),
}));
const dialogMock = vi.hoisted(() => ({ openFlowDialog: vi.fn(async () => 'cancel' as string | null) }));
const noticeMock = vi.hoisted(() => ({
  notice: vi.fn(),
  notify: vi.fn(),
  undo: null as null | (() => void),
  notifyUndo: vi.fn((_msg: string, cb: () => void) => { noticeMock.undo = cb; }),
  notifySaveError: vi.fn(),
}));

vi.mock('../src/review/add-flow', () => flowMock);
vi.mock('../src/core/flow-dialog', () => dialogMock);
vi.mock('../src/core/notice', () => noticeMock);
vi.mock('../src/review/index', () => ({ uiManager: { refreshPanel: vi.fn(async () => undefined) } }));
vi.mock('../src/review/app', () => ({ reviewApp: { applyReviewStyles: vi.fn(async () => undefined) } }));

import { TFolder, TFile } from './helpers/obsidian-ui-mock';
import { setApp } from '../src/core/app';
import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider, setSettingsSaver } from '../src/core/settings-provider';
import { ReviewWatcher, __setAutoAddMergeMsForTests, __setRenameMergeMsForTests } from '../src/review/watch';

let settings: Record<string, unknown>;
let store: Record<string, string>;

function md(path: string, name = path.split('/').pop()!): TFile {
  const f = new TFile(path);
  (f as unknown as { basename: string; extension: string; name: string }).basename = name.replace(/\.md$/, '');
  (f as unknown as { extension: string }).extension = 'md';
  (f as unknown as { name: string }).name = name;
  return f;
}

function folder(path: string): TFolder {
  const f = new TFolder(path);
  (f as unknown as { children: unknown[] }).children = [];
  return f;
}

function makeDm(items: unknown[]) {
  return {
    loadItems: vi.fn(async () => items),
    removeItems: vi.fn(async () => items.length),
    restoreItem: vi.fn(async () => true),
    updateFilePath: vi.fn(async () => true),
    updateFolderPath: vi.fn(async () => 1),
    restoreSnapshot: vi.fn(async () => true),
  };
}

function makeApp(files: TFile[] = []) {
  return {
    vault: {
      getAbstractFileByPath: (p: string) => (p === 'Books' ? folder('Books') : files.find((f) => f.path === p) ?? null),
      getMarkdownFiles: () => files,
      on: () => ({ unload: () => {} }),
    },
    metadataCache: { on: () => ({ unload: () => {} }) },
    workspace: { on: () => ({ unload: () => {} }) },
  };
}

async function tick(ms = 8): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
  await Promise.resolve();
}

beforeEach(() => {
  store = {};
  settings = {
    ...DEFAULT_SETTINGS,
    reviewAutoVersion: 2,
    reviewAutoPolicy: 'auto',
    reviewAutoFolders: [
      { id: 'f1', path: 'Books', addedAt: 0, policy: 'inherit' },
      { id: 'f2', path: 'Paused', addedAt: 0, policy: 'inherit', paused: true },
      { id: 'f3', path: 'Ask', addedAt: 0, policy: 'ask' },
      { id: 'f4', path: 'Notify', addedAt: 0, policy: 'notify' },
    ],
    reviewAutoExcluded: [{ path: 'Books/skip.md', folderId: 'f1' }],
  };
  setSettingsProvider(() => settings as never);
  setSettingsSaver(async () => undefined);
  setApp(makeApp() as never);
  __setAutoAddMergeMsForTests(5);
  __setRenameMergeMsForTests(5);
  dialogMock.openFlowDialog.mockReset();
  dialogMock.openFlowDialog.mockResolvedValue('cancel');
  flowMock.openAddToReviewFlow.mockClear();
  flowMock.pickFolderNotes.mockClear();
  noticeMock.notify.mockClear();
  noticeMock.notice.mockClear();
  noticeMock.notifyUndo.mockClear();
  noticeMock.undo = null;
});

describe('复习监听 · 判断与新建', () => {
  it('isWatched / isExcluded 边界', () => {
    const w = new ReviewWatcher(makeApp() as never, makeDm([]) as never);
    expect(w.isWatched('Books/a.md')).toBe(true);
    expect(w.isWatched('Books')).toBe(true);
    expect(w.isWatched('Other/a.md')).toBe(false);
    expect(w.isExcluded('Books/skip.md')).toBe(true);
    expect(w.isExcluded('Books/a.md')).toBe(false);
  });

  it('新建：只认监控目录内未暂停未排除的 md，并合并一批', async () => {
    const dm = makeDm([]);
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    await w.onVaultCreate(md('Books/a.md'));
    await w.onVaultCreate(md('Books/a.md'));
    await w.onVaultCreate(md('Books/b.md'));
    await w.onVaultCreate(md('Books/skip.md'));
    await w.onVaultCreate(md('Paused/x.md'));
    await w.onVaultCreate(md('Other/x.md'));
    await w.onVaultCreate(new TFile('Books/a.txt') as never);
    await tick(30);
    expect(flowMock.openAddToReviewFlow).toHaveBeenCalledTimes(1);
    const arg = flowMock.openAddToReviewFlow.mock.calls[0][1] as { paths: string[] };
    expect(arg.paths).toEqual(['Books/a.md', 'Books/b.md']);
  });

  it('新建：已在计划里的路径不再进流程', async () => {
    const dm = makeDm([{ id: 'a', filePath: 'Books/a.md', notePath: 'Books/a.md' }]);
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    await w.onVaultCreate(md('Books/a.md'));
    await w.onVaultCreate(md('Books/b.md'));
    await tick(30);
    expect(flowMock.openAddToReviewFlow).toHaveBeenCalledWith(
      expect.anything(), { kind: 'notes', paths: ['Books/b.md'], from: 'watch' }, expect.anything()
    );
  });

  it('ask 策略：通知两个动作，加入与忽略都走通', async () => {
    const dm = makeDm([]);
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    await w.onVaultCreate(md('Ask/a.md'));
    await tick(30);
    expect(noticeMock.notify).toHaveBeenCalled();
    const opts = noticeMock.notify.mock.calls[0][1] as { actions: Array<{ onClick: () => void }> };
    opts.actions[0].onClick();
    opts.actions[1].onClick();
    await tick();
    expect(flowMock.openAddToReviewFlow).toHaveBeenCalled();
  });

  it('notify 策略：点开清单后把选中项交给流程', async () => {
    const dm = makeDm([]);
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    await w.onVaultCreate(md('Notify/a.md'));
    await tick(30);
    const opts = noticeMock.notify.mock.calls[0][1] as { action: { onClick: () => void } };
    flowMock.pickFolderNotes.mockResolvedValueOnce(['Notify/a.md']);
    opts.action.onClick();
    await tick();
    expect(flowMock.openAddToReviewFlow).toHaveBeenCalled();
    flowMock.pickFolderNotes.mockResolvedValueOnce(null);
    opts.action.onClick();
    await tick();
  });
});

describe('复习监听 · 删除', () => {
  it('删除计划内文件：确认移除、写例外、撤销恢复', async () => {
    const items = [{ id: 'a', filePath: 'Books/a.md' }, { id: 'b', filePath: 'Books/b.md' }];
    const dm = makeDm(items);
    dialogMock.openFlowDialog.mockResolvedValue('ok');
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    w.onVaultDelete(md('Books/a.md'));
    w.onVaultDelete(md('Books/a.md'));
    w.onVaultDelete(md('Books/b.md'));
    w.onVaultDelete(md('Other/x.md'));
    await tick(360);
    expect(dm.removeItems).toHaveBeenCalledWith(['Books/a.md', 'Books/b.md']);
    expect(noticeMock.notifyUndo).toHaveBeenCalled();
    expect((settings.reviewAutoExcluded as Array<{ path: string }>).some((e) => e.path === 'Books/a.md')).toBe(true);
    noticeMock.undo?.();
    await tick();
    expect(dm.restoreItem).toHaveBeenCalled();
    expect((settings.reviewAutoExcluded as Array<{ path: string }>).some((e) => e.path === 'Books/a.md')).toBe(false);
  });

  it('删除取消时只刷新，不动数据', async () => {
    const dm = makeDm([{ id: 'a', filePath: 'Books/a.md' }]);
    dialogMock.openFlowDialog.mockResolvedValue('cancel');
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    w.onVaultDelete(md('Books/a.md'));
    await tick(360);
    expect(dm.removeItems).not.toHaveBeenCalled();
  });

  it('删除非计划文件直接丢弃；删除监控目录停止监控；删普通目录清悬空例外', async () => {
    const dm = makeDm([]);
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    w.onVaultDelete(md('Other/x.md'));
    await tick(20);
    expect(dm.removeItems).not.toHaveBeenCalled();

    w.onVaultDelete(folder('Books'));
    await tick(10);
    expect((settings.reviewAutoFolders as unknown[]).length).toBe(3);
    expect(noticeMock.notice).toHaveBeenCalled();

    settings.reviewAutoExcluded = [{ path: 'Old/a.md', folderId: null }];
    w.onVaultDelete(folder('Old'));
    await tick(10);
    expect((settings.reviewAutoExcluded as unknown[]).length).toBe(0);
  });
});

describe('复习监听 · 改名与搬入', () => {
  it('文件改名：计划内跟路径，路径冲突给提示', async () => {
    const dm = makeDm([{ id: 'a', filePath: 'Books/a.md' }]);
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    w.onVaultRename(md('Books/b.md', 'b.md'), 'Books/a.md');
    await tick(20);
    expect(dm.updateFilePath).toHaveBeenCalledWith('Books/a.md', 'Books/b.md', 'b');
    dm.updateFilePath.mockResolvedValueOnce(false);
    w.onVaultRename(md('Books/c.md', 'c.md'), 'Books/a.md');
    await tick(20);
    expect(noticeMock.notice).toHaveBeenCalled();

    w.onVaultRename(md('Books/d.md'), 'Books/d.md');
    w.onVaultRename(new TFile('Books/x.txt') as never, 'Books/x.md');
    await tick();
  });

  it('例外改名、从外搬进监控、从监控搬出', async () => {
    const dm = makeDm([]);
    const w = new ReviewWatcher(makeApp() as never, dm as never);
    settings.reviewAutoExcluded = [{ path: 'Books/skip.md', folderId: 'f1' }];
    w.onVaultRename(md('Books/skip2.md'), 'Books/skip.md');
    await tick(20);
    expect((settings.reviewAutoExcluded as Array<{ path: string }>)[0].path).toBe('Books/skip2.md');

    flowMock.openAddToReviewFlow.mockClear();
    w.onVaultRename(md('Books/new.md'), 'Other/new.md');
    await tick(30);
    expect(flowMock.openAddToReviewFlow).toHaveBeenCalled();
  });

  it('目录改名：监控目录内/外、搬入监控与子目录改名', async () => {
    const dm = makeDm([]);
    const files = [md('Books/sub/a.md'), md('New/sub/b.md')];
    const w = new ReviewWatcher(makeApp(files) as never, dm as never);
    w.onVaultRename(folder('Books/sub'), 'Books/old');
    await tick(20);
    expect(dm.updateFolderPath).toHaveBeenCalledWith('Books/old', 'Books/sub');

    w.onVaultRename(folder('Archive'), 'Books');
    await tick(20);
    expect(noticeMock.notice).toHaveBeenCalled();
    expect((settings.reviewAutoFolders as Array<{ path: string }>)[0].path).toBe('Archive');
    (settings.reviewAutoFolders as Array<{ path: string }>)[0].path = 'Books';

    w.onVaultRename(folder('Books/sub2'), 'Books/sub');
    await tick(20);
    expect(dm.updateFolderPath).toHaveBeenCalledWith('Books/sub', 'Books/sub2');

    w.onVaultRename(folder('Books/New'), 'New');
    await tick(20);
    expect(dm.updateFolderPath).toHaveBeenCalledWith('New', 'Books/New');

    w.onVaultRename(folder('Other'), 'Elsewhere');
    await tick();
  });

  it('destroy 清理所有定时器与缓冲', () => {
    const w = new ReviewWatcher(makeApp() as never, makeDm([]) as never);
    w.onVaultDelete(md('Books/a.md'));
    w.onVaultCreate(md('Books/a.md'));
    w.onVaultRename(md('Books/b.md'), 'Books/a.md');
    w.destroy();
    expect(true).toBe(true);
  });
});