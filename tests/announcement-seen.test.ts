import { describe, expect, it } from 'vitest';
import {
  ANNOUNCEMENT_SEEN_MAX,
  addAnnouncementSeenId,
  announcementSeenPath,
  markAnnouncementSeen,
  parseAnnouncementSeenIds,
  readAnnouncementSeen,
  type AnnouncementSeenAdapter,
  type AnnouncementSeenEnv,
} from '../src/review/ui/announcement-seen';

/** 内存假 adapter：不碰 vault / 磁盘，纯跑读写与裁剪逻辑 */
function memoryAdapter(): AnnouncementSeenAdapter & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async exists(p) { return files.has(p); },
    async read(p) { return files.get(p) ?? ''; },
    async write(p, d) { files.set(p, d); },
  };
}

function envFor(adapter: AnnouncementSeenAdapter): AnnouncementSeenEnv {
  return { configDir: '.obsidian', adapter };
}

const seenPath = announcementSeenPath('.obsidian');

describe('共用已读记录（announcement-seen 纯逻辑）', () => {
  it('解析：坏内容 / 非数组 ids 一律当空；去重、trim、最多 50 条', () => {
    expect(parseAnnouncementSeenIds(null)).toEqual([]);
    expect(parseAnnouncementSeenIds('{坏 json')).toEqual([]);
    expect(parseAnnouncementSeenIds({ ids: 'nope' })).toEqual([]);
    expect(parseAnnouncementSeenIds({ ids: ['a', ' a ', 'a', 42, 'b'] })).toEqual(['a', 'b']);
    const many = Array.from({ length: ANNOUNCEMENT_SEEN_MAX + 5 }, (_, i) => `id-${i}`);
    const parsed = parseAnnouncementSeenIds({ ids: many });
    expect(parsed).toHaveLength(ANNOUNCEMENT_SEEN_MAX);
    // FIFO：最早的 5 条被裁掉，保留最近 50 条
    expect(parsed[0]).toBe('id-5');
    expect(parsed[parsed.length - 1]).toBe(`id-${ANNOUNCEMENT_SEEN_MAX + 4}`);
  });

  it('追加：去重后挪到末尾，超出 50 条丢最前面的', () => {
    const next = addAnnouncementSeenId(['a', 'b'], 'a');
    expect(next).toEqual(['b', 'a']);
    const full = addAnnouncementSeenId(
      Array.from({ length: ANNOUNCEMENT_SEEN_MAX }, (_, i) => `id-${i}`),
      'new',
    );
    expect(full).toHaveLength(ANNOUNCEMENT_SEEN_MAX);
    expect(full[0]).toBe('id-1');
    expect(full[ANNOUNCEMENT_SEEN_MAX - 1]).toBe('new');
  });

  it('读：文件不存在 / 读坏 → 空数组；正常读回 ids', async () => {
    const adapter = memoryAdapter();
    const env = envFor(adapter);
    await expect(readAnnouncementSeen(env)).resolves.toEqual([]);

    adapter.files.set(seenPath, '{坏 json');
    await expect(readAnnouncementSeen(env)).resolves.toEqual([]);

    adapter.files.set(seenPath, JSON.stringify({ ids: ['x', 'y'] }));
    await expect(readAnnouncementSeen(env)).resolves.toEqual(['x', 'y']);
  });

  it('记：去重追加并裁剪到 50；写失败静默不抛', async () => {
    const adapter = memoryAdapter();
    const env = envFor(adapter);

    await markAnnouncementSeen(env, 'one');
    await markAnnouncementSeen(env, 'two');
    await markAnnouncementSeen(env, 'one'); // 重复不新增
    await expect(readAnnouncementSeen(env)).resolves.toEqual(['two', 'one']);

    const failing: AnnouncementSeenAdapter = {
      async exists() { return false; },
      async read() { return ''; },
      async write() { throw new Error('disk full'); },
    };
    // 写失败不拦弹窗：不抛错，文件里仍是旧内容
    await expect(markAnnouncementSeen(envFor(failing), 'three')).resolves.toBeUndefined();
  });
});
