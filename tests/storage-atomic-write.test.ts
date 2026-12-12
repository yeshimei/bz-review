/**
 * 原子写（core/storage.ts 的 writeAtomic，经 jsonFileStore.write 触发）
 *
 * 直接覆盖原文件写到一半崩溃会留半截 JSON，下次被当坏档清空。原子写先写同目录
 * 临时文件再 rename 盖掉正式档；rename 不可用或失败时回退原写法并清临时文件。
 * 这里钉住可观测结果：临时文件先落盘、rename 换正式档；失败回退时临时文件被清、
 * 正式档走 modify 写回；适配器无 rename 时不产生临时文件；库根目录临时名不带前导斜杠。
 */
import { describe, expect, it } from 'vitest';
import { jsonFileStore, type StorageApp } from '../src/core/storage';

interface FakeAdapter {
  exists: (p: string) => Promise<boolean>;
  read: (p: string) => Promise<string>;
  write: (p: string, data: string) => Promise<void>;
  stat: () => Promise<{ mtime: number; ctime: number; size: number } | null>;
  rename?: (from: string, to: string) => Promise<void>;
  remove?: (p: string) => Promise<void>;
}

function makeEnv(opts: { renameImpl?: (from: string, to: string) => Promise<void>; removeImpl?: (p: string) => Promise<void>; hasRename?: boolean }) {
  const disk = new Map<string, string>();
  const writes: Array<{ path: string; data: string }> = [];
  const renames: Array<{ from: string; to: string }> = [];
  const removes: string[] = [];

  const adapter: FakeAdapter = {
    exists: async (p) => disk.has(p),
    read: async (p) => disk.get(p) ?? '',
    write: async (p, data) => {
      writes.push({ path: p, data });
      disk.set(p, data);
    },
    stat: async () => null,
  };
  if (opts.hasRename !== false) {
    adapter.rename = async (from, to) => {
      renames.push({ from, to });
      const content = disk.get(from);
      if (content === undefined) throw new Error('rename: 临时文件不存在');
      disk.delete(from);
      disk.set(to, content);
    };
  }
  if (opts.removeImpl) adapter.remove = opts.removeImpl;
  else adapter.remove = async (p) => { removes.push(p); disk.delete(p); };

  const file = { path: '' };
  const app = {
    vault: {
      adapter: adapter as StorageApp['vault']['adapter'],
      getAbstractFileByPath: (p: string) => (disk.has(p) ? { ...file, path: p } : null),
      create: async (p: string, data: string) => { disk.set(p, data); return { path: p }; },
      createFolder: async () => undefined,
      modify: async (f: { path: string }, c: string) => { disk.set(f.path, c); },
      read: async (f: { path: string }) => disk.get(f.path) ?? '',
    },
  } as unknown as StorageApp;

  return { app, disk, writes, renames, removes };
}

const NEW = { v: 'new' };
const OLD = { v: 'old' };

describe('writeAtomic：正常路径', () => {
  it('先写临时文件再 rename 到正式路径，正式档内容为新值', async () => {
    const env = makeEnv({});
    const formal = 'storage/review.json';
    env.disk.set(formal, JSON.stringify(OLD));

    await jsonFileStore(formal, { app: env.app }).write(NEW);

    expect(env.writes).toHaveLength(1);
    const temp = env.writes[0].path;
    expect(temp).not.toBe(formal);
    expect(temp).toMatch(/^storage\/\.review\.json\.tmp-/);
    expect(env.writes[0].data).toBe(JSON.stringify(NEW, null, 2));
    expect(env.renames).toEqual([{ from: temp, to: formal }]);
    expect(env.disk.get(formal)).toBe(JSON.stringify(NEW, null, 2));
    expect(env.removes).toHaveLength(0);
  });

  it('库根目录文件没有路径段时，临时文件名不带前导斜杠', async () => {
    const env = makeEnv({});
    const formal = 'review.json';
    env.disk.set(formal, JSON.stringify(OLD));

    await jsonFileStore(formal, { app: env.app }).write(NEW);

    const temp = env.writes[0].path;
    expect(temp.startsWith('/')).toBe(false);
    expect(temp).toMatch(/^\.review\.json\.tmp-/);
    expect(env.disk.get(formal)).toBe(JSON.stringify(NEW, null, 2));
  });
});

describe('writeAtomic：失败回退', () => {
  it('rename 抛错时清理临时文件并回退 modify 原写法，正式档写回新值', async () => {
    const env = makeEnv({});
    const formal = 'storage/review.json';
    env.disk.set(formal, JSON.stringify(OLD));
    // 覆盖 rename：抛错，不挪盘
    env.app.vault.adapter.rename = async () => { throw new Error('rename 失败'); };

    await jsonFileStore(formal, { app: env.app }).write(NEW);

    // 临时文件被清理
    expect(env.removes).toHaveLength(1);
    const temp = env.removes[0];
    expect(temp).toMatch(/^storage\/\.review\.json\.tmp-/);
    expect(env.disk.has(temp)).toBe(false);
    // 正式档回退 modify 写回新值，仍是旧写法可观测的结果
    expect(env.disk.get(formal)).toBe(JSON.stringify(NEW, null, 2));
  });

  it('适配器没有 rename 方法时直接回退，不产生临时文件', async () => {
    const env = makeEnv({ hasRename: false });
    const formal = 'storage/review.json';
    env.disk.set(formal, JSON.stringify(OLD));

    await jsonFileStore(formal, { app: env.app }).write(NEW);

    expect(env.writes).toHaveLength(0);
    expect(env.removes).toHaveLength(0);
    expect(env.disk.get(formal)).toBe(JSON.stringify(NEW, null, 2));
  });

  it('rename 失败后的临时文件清理失败不阻塞回退主流程', async () => {
    const env = makeEnv({
      removeImpl: async () => { throw new Error('remove 也失败'); },
    });
    const formal = 'storage/review.json';
    env.disk.set(formal, JSON.stringify(OLD));
    env.app.vault.adapter.rename = async () => { throw new Error('rename 失败'); };

    await expect(jsonFileStore(formal, { app: env.app }).write(NEW)).resolves.toBeUndefined();
    expect(env.disk.get(formal)).toBe(JSON.stringify(NEW, null, 2));
  });
});

