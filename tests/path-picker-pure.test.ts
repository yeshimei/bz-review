import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/core/notice', () => ({
  notifySaveError: vi.fn(),
  notifyActionError: vi.fn(),
}));

import {
  collectVaultFolders,
  fileDiskPath,
  foldersFromFiles,
  isExcludedPath,
  normalizePicked,
  pickSystemFiles,
  pickSystemFolder,
  setSystemFolderPicker,
} from '../src/core/path-picker';

describe('isExcludedPath', () => {
  it('空路径与普通路径不排除', () => {
    expect(isExcludedPath('')).toBe(false);
    expect(isExcludedPath('笔记/日记')).toBe(false);
    expect(isExcludedPath('CONFIG/.ENCRYPT')).toBe(false);
  });

  it('任一层命中环境目录即排除', () => {
    expect(isExcludedPath('node_modules')).toBe(true);
    expect(isExcludedPath('CODE/node_modules/pkg')).toBe(true);
    expect(isExcludedPath('笔记/.trash/旧稿')).toBe(true);
    expect(isExcludedPath('.git/objects')).toBe(true);
    expect(isExcludedPath('.obsidian/plugins')).toBe(true);
  });
});

describe('foldersFromFiles', () => {
  it('聚合全部祖先并带上库根', () => {
    expect(foldersFromFiles(['a/b/c.md', 'a/d.md', 'e.md'])).toEqual(['', 'a', 'a/b']);
  });

  it('跳过环境目录子树，也跳过其中的文件', () => {
    expect(foldersFromFiles(['CODE/node_modules/pkg/README.md', 'CODE/x.md'])).toEqual([
      '',
      'CODE',
    ]);
  });

  it('空输入只返回库根', () => {
    expect(foldersFromFiles([])).toEqual(['']);
  });
});

describe('normalizePicked', () => {
  it('去空白、去首尾斜杠、去重并保留库根', () => {
    expect(normalizePicked([' a/b/ ', '/c/', 'a/b', '', '/', '   '])).toEqual([
      'a/b',
      'c',
      '',
    ]);
  });

  it('纯空白项丢弃，纯斜杠归为库根且只留一个', () => {
    expect(normalizePicked([' ', '/', '///', 'x'])).toEqual(['', 'x']);
  });
});

describe('collectVaultFolders', () => {
  it('合并文件聚合与 adapter 递归，剪掉环境目录', async () => {
    const list = vi.fn(async (dir: string) => {
      if (dir === '') return { folders: ['/空目录/', 'node_modules', 'A'] };
      if (dir === 'A') return { folders: ['A/B'] };
      return { folders: [] };
    });
    await expect(
      collectVaultFolders({
        vault: {
          getFiles: () => [{ path: 'A/note.md' }, { path: 'C/note.md' }],
          adapter: { list },
        },
      })
    ).resolves.toEqual(['', 'A', 'A/B', 'C', '空目录']);
  });

  it('根目录 list 失败时回退 /', async () => {
    const list = vi.fn(async (dir: string) => {
      if (dir === '') throw new Error('bad root');
      if (dir === '/') return { folders: ['X'] };
      return { folders: [] };
    });
    await expect(collectVaultFolders({ vault: { adapter: { list } } })).resolves.toEqual(['', 'X']);
    expect(list).toHaveBeenCalledWith('/');
  });

  it('adapter 完全失败时静默回落文件聚合', async () => {
    const list = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(
      collectVaultFolders({ vault: { getFiles: () => [{ path: 'D/n.md' }], adapter: { list } } })
    ).resolves.toEqual(['', 'D']);
  });

  it('没有 vault / getFiles 抛错也不崩', async () => {
    await expect(collectVaultFolders({})).resolves.toEqual(['']);
    await expect(
      collectVaultFolders({
        vault: {
          getFiles: () => {
            throw new Error('boom');
          },
        },
      })
    ).resolves.toEqual(['']);
  });

  it('深度超过 40 层停止递归', async () => {
    let calls = 0;
    const list = vi.fn(async (dir: string) => {
      calls += 1;
      return { folders: [`${dir ? `${dir}/` : ''}d${calls}`] };
    });
    const out = await collectVaultFolders({ vault: { adapter: { list } } });
    expect(calls).toBe(41);
    expect(out.length).toBe(42);
  });
});

describe('系统文件夹 / 文件选择', () => {
  const g = globalThis as unknown as Record<string, unknown>;

  afterEach(() => {
    setSystemFolderPicker(null);
    delete g.window;
  });

  it('注入选择器：归一尾斜杠；取消返回 null；抛错也返回 null', async () => {
    setSystemFolderPicker(async () => 'D:\\资料\\');
    await expect(pickSystemFolder()).resolves.toBe('D:/资料');

    setSystemFolderPicker(async () => null);
    await expect(pickSystemFolder()).resolves.toBeNull();

    setSystemFolderPicker(async () => {
      throw new Error('no dialog');
    });
    await expect(pickSystemFolder()).resolves.toBeNull();
  });

  it('pickSystemFiles：取消返回空、路径归一、无对话框返回空', async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: ['D:\\a.png'] }));
    g.window = { require: () => ({ dialog: { showOpenDialog } }) };
    await expect(pickSystemFiles('选图', [{ name: '图片', ext: ['png'] }])).resolves.toEqual([]);

    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['D:\\a.png', 'E:\\b\\'] });
    await expect(pickSystemFiles('选图', [])).resolves.toEqual(['D:/a.png', 'E:/b']);

    g.window = { require: () => ({}) };
    await expect(pickSystemFiles('选图', [])).resolves.toEqual([]);
  });

  it('pickSystemFiles：对话框抛错返回空数组', async () => {
    g.window = {
      require: () => ({
        dialog: {
          showOpenDialog: async () => {
            throw new Error('boom');
          },
        },
      }),
    };
    await expect(pickSystemFiles('选图', [])).resolves.toEqual([]);
  });

  it('fileDiskPath：旧 File.path 优先，其次 webUtils，取不到回落空串', () => {
    expect(fileDiskPath({ path: 'D:\\old.png' } as unknown as File)).toBe('D:\\old.png');

    g.window = {
      require: () => ({ webUtils: { getPathForFile: () => 'E:\\new.png' } }),
    };
    expect(fileDiskPath({} as File)).toBe('E:\\new.png');

    g.window = {
      require: () => ({
        webUtils: {
          getPathForFile: () => {
            throw new Error('boom');
          },
        },
      }),
    };
    expect(fileDiskPath({} as File)).toBe('');

    g.window = {};
    expect(fileDiskPath({} as File)).toBe('');
  });
});