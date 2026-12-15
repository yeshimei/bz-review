// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const flow = vi.hoisted(() => ({ answers: [] as Array<string | null>, calls: [] as Array<{ title?: string }> }));
vi.mock('../src/core/flow-dialog', () => ({
  openFlowDialog: async (o: { title?: string }) => {
    flow.calls.push(o);
    return flow.answers.length ? flow.answers.shift() : 'cancel';
  },
}));

const picks = vi.hoisted(() => ({
  folder: [] as string[],
  notes: null as string[] | null,
  add: [] as Array<{ opts?: { onAdded?: (r: { added: number }) => void } }>,
}));
vi.mock('../src/core/folder-pick', () => ({ pickFolderNative: async () => picks.folder }));
vi.mock('../src/review/add-flow', () => ({
  pickFolderNotes: async () => picks.notes,
  openAddToReviewFlow: async (_app: unknown, _req: unknown, opts: { onAdded?: (r: { added: number }) => void }) => {
    picks.add.push({ opts });
  },
}));

const notices = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock('../src/core/notice', () => ({ notice: (msg: string) => { notices.list.push(msg); } }));

import { TFolder } from 'obsidian';
import { setSettingsProvider } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';
import {
  addManualExclusion,
  addManualExclusions,
  addWatchedFolder,
  clearOrphanExclusions,
  commitAutoConfig,
  currentAutoConfig,
  effectivePolicyOf,
  openIntakeForFolder,
  pendingNotesForFolder,
  recordAutoAdded,
  relocateFolderAction,
  removeWatchedFolderAction,
  restoreExclusion,
  setFolderPolicy,
  setGlobalPolicy,
  toggleFolderPaused,
} from '../src/review/auto/auto-actions';

let settings: Record<string, unknown>;
const dm = {
  loadItems: vi.fn(async () => [] as Array<{ filePath?: string; card?: { notePath?: string } }>),
  removeItems: vi.fn(async () => {}),
  updateFolderPath: vi.fn(async () => {}),
};

function appWith(files: string[], folders: string[] = ['Books', 'Empty', 'Other']) {
  return {
    vault: {
      getMarkdownFiles: () => files.map((path) => ({ path })),
      getAbstractFileByPath: (p: string) => (folders.includes(p) ? new TFolder(p) : null),
    },
  };
}

function seed(cfg: { policy?: string; folders?: unknown[]; excluded?: unknown[] } = {}) {
  settings.reviewAutoVersion = 2;
  settings.reviewAutoFolders = cfg.folders ?? [];
  settings.reviewAutoPolicy = cfg.policy ?? 'ask';
  settings.reviewAutoExcluded = cfg.excluded ?? [];
}

beforeEach(() => {
  document.body.innerHTML = '';
  settings = { ...DEFAULT_SETTINGS, reviewAutoVersion: 2, reviewAutoFolders: [], reviewAutoPolicy: 'ask', reviewAutoExcluded: [] };
  setSettingsProvider(() => settings as never);
  flow.answers = [];
  flow.calls = [];
  picks.folder = [];
  picks.notes = null;
  picks.add = [];
  notices.list = [];
  dm.loadItems.mockReset();
  dm.loadItems.mockResolvedValue([]);
  dm.removeItems.mockReset();
  dm.updateFolderPath.mockReset();
});

describe('自动加入动作', () => {
  it('读配置与提交落盘/旧字段镜像', async () => {
    seed();
    expect(currentAutoConfig().policy).toBe('ask');
    const next = await commitAutoConfig((c) => ({ ...c, policy: 'auto' }));
    expect(next.policy).toBe('auto');
    expect(settings.reviewAutoPolicy).toBe('auto');
    expect(settings.reviewWatchedFolders).toEqual([]);
  });

  it('候选过滤：已入库、已排除、目录外', async () => {
    seed({ folders: [{ id: 'a', path: 'Books', addedAt: 1, policy: 'inherit' }], excluded: [{ path: 'Books/b.md', folderId: 'a', reason: 'manual', at: 1 }] });
    dm.loadItems.mockResolvedValue([{ filePath: 'Books/a.md' }]);
    const app = appWith(['Books/a.md', 'Books/b.md', 'Books/c.md', 'Other/d.md']);
    expect(await pendingNotesForFolder(app as never, dm as never, 'Books')).toEqual(['Books/c.md']);
  });

  it('添加目录：空路径/重复/不存在/无存量直接加', async () => {
    seed();
    const app = appWith(['Books/a.md']);
    expect(await addWatchedFolder(app as never, dm as never, '')).toBe(false);
    expect(await addWatchedFolder(app as never, dm as never, 'Nope')).toBe(false);
    dm.loadItems.mockResolvedValue([{ filePath: 'Books/a.md' }]);
    expect(await addWatchedFolder(app as never, dm as never, 'Books')).toBe(true);
    expect(await addWatchedFolder(app as never, dm as never, 'Books')).toBe(false);
    expect(currentAutoConfig().folders).toHaveLength(1);
  });

  it('添加有存量：取消/看住/收编', async () => {
    seed();
    const app = appWith(['Books/a.md']);
    expect(await addWatchedFolder(app as never, dm as never, 'Books')).toBe(false);
    expect(flow.calls).toHaveLength(1);

    seed();
    flow.answers = ['watch'];
    expect(await addWatchedFolder(app as never, dm as never, 'Books')).toBe(true);

    seed();
    flow.answers = ['intake'];
    picks.notes = ['Books/a.md'];
    expect(await addWatchedFolder(app as never, dm as never, 'Books')).toBe(true);
    expect(picks.add).toHaveLength(1);
    picks.add[0].opts?.onAdded?.({ added: 2 });
    await new Promise((r) => setTimeout(r, 0));
    expect(currentAutoConfig().folders[0].addedTotal).toBe(2);
  });

  it('收编流程：目录不在/无候选/取消/空选/成功', async () => {
    seed({ folders: [{ id: 'a', path: 'Books', addedAt: 1, policy: 'inherit' }] });
    const app = appWith(['Books/a.md']);
    await openIntakeForFolder(app as never, dm as never, 'none');
    dm.loadItems.mockResolvedValue([{ filePath: 'Books/a.md' }]);
    await openIntakeForFolder(app as never, dm as never, 'a');
    expect(notices.list.some((n) => n.includes('没有'))).toBe(true);
    picks.notes = null;
    await openIntakeForFolder(app as never, dm as never, 'a', ['Books/a.md']);
    picks.notes = [];
    await openIntakeForFolder(app as never, dm as never, 'a', ['Books/a.md']);
    picks.notes = ['Books/a.md'];
    await openIntakeForFolder(app as never, dm as never, 'a', ['Books/a.md']);
    expect(picks.add).toHaveLength(1);
  });

  it('移除目录：不在/取消/只移除/连同记录删除', async () => {
    seed({
      folders: [
        { id: 'a', path: 'Books', addedAt: 1, policy: 'inherit' },
        { id: 'b', path: 'Other', addedAt: 1, policy: 'inherit' },
      ],
      excluded: [{ path: 'Books/x.md', folderId: 'a', reason: 'delete', at: 1 }],
    });
    dm.loadItems.mockResolvedValue([{ filePath: 'note:Books/a.md' }, { filePath: 'note:Books/b.md' }]);
    await removeWatchedFolderAction(dm as never, 'none');
    await removeWatchedFolderAction(dm as never, 'a');
    expect(currentAutoConfig().folders).toHaveLength(2);

    flow.answers = ['remove'];
    await removeWatchedFolderAction(dm as never, 'a');
    expect(currentAutoConfig().folders).toHaveLength(1);
    expect(dm.removeItems).not.toHaveBeenCalled();

    seed({ folders: [{ id: 'a', path: 'Books', addedAt: 1, policy: 'inherit' }] });
    flow.answers = ['purge'];
    await removeWatchedFolderAction(dm as never, 'a');
    expect(dm.removeItems).toHaveBeenCalledWith(['Books/a.md', 'Books/b.md']);
  });

  it('重定位：不在/同路径/撞已有/成功', async () => {
    seed({ folders: [
      { id: 'a', path: 'Books', addedAt: 1, policy: 'inherit' },
      { id: 'b', path: 'Other', addedAt: 1, policy: 'inherit' },
    ] });
    const app = appWith([], ['Books', 'Other', 'New']);
    await relocateFolderAction(app as never, dm as never, 'none');
    picks.folder = [''];
    await relocateFolderAction(app as never, dm as never, 'a');
    picks.folder = ['Books'];
    await relocateFolderAction(app as never, dm as never, 'a');
    picks.folder = ['Other'];
    await relocateFolderAction(app as never, dm as never, 'a');
    picks.folder = ['New'];
    await relocateFolderAction(app as never, dm as never, 'a');
    expect(dm.updateFolderPath).toHaveBeenCalledWith('Books', 'New');
  });

  it('策略、暂停、例外与统计', async () => {
    seed({ folders: [{ id: 'a', path: 'Books', addedAt: 1, policy: 'inherit', paused: false }] });
    await setGlobalPolicy('auto');
    expect(currentAutoConfig().policy).toBe('auto');
    await setFolderPolicy('a', 'ask');
    expect(currentAutoConfig().folders[0].policy).toBe('ask');
    await toggleFolderPaused('none');
    await toggleFolderPaused('a');
    expect(currentAutoConfig().folders[0].paused).toBe(true);
    await toggleFolderPaused('a');
    expect(currentAutoConfig().folders[0].paused).toBeFalsy();

    await restoreExclusion('Books/a.md');
    await addManualExclusion('Books/a.md');
    expect(currentAutoConfig().excluded).toHaveLength(1);
    await addManualExclusions([]);
    await addManualExclusions(['Books/b.md', 'Books/c.md']);
    expect(currentAutoConfig().excluded).toHaveLength(3);
    await clearOrphanExclusions();
    expect(effectivePolicyOf('a')).toBe('ask');
    expect(effectivePolicyOf('none')).toBeNull();

    await recordAutoAdded('a', 0);
    await recordAutoAdded('a', 3);
    expect(currentAutoConfig().folders[0].addedTotal).toBe(3);
  });
});