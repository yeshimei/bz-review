/* ============================================================
 * bz Review · 公告共用已读（review/ui/announcement-seen.ts）
 *
 * 2026-12-31 六插件统一规格（docs/announcement-spec.md 第 8.3 节）：
 * 同一个库里六个插件共用一份已读记录，同一条公告只弹一次。
 *   - 文件：<vault.configDir>/bz-announcement-seen.json
 *   - 结构：{ "ids": ["newyear-2027-sale", …] }，最多 50 条，先进先出裁剪
 *   - 读失败 / 不存在 / JSON 坏 / ids 不是数组 → 当空；写失败不拦弹窗
 *     （本插件自己的 announcementSeenId 照旧兜底）
 *
 * 读写走一个最小 adapter 接口，纯逻辑可在测试里用内存假 adapter 跑。
 * ============================================================ */

export const ANNOUNCEMENT_SEEN_FILE = 'bz-announcement-seen.json';
export const ANNOUNCEMENT_SEEN_MAX = 50;

/** 最小文件读写接口（生产环境接 vault.adapter，测试接内存假实现） */
export interface AnnouncementSeenAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
}

/** 已读记录所在环境：库配置目录 + 文件 adapter */
export interface AnnouncementSeenEnv {
  configDir: string;
  adapter: AnnouncementSeenAdapter;
}

/** 共用已读文件的路径（拿不到 configDir 返回空串） */
export function announcementSeenPath(configDir: string): string {
  const dir = String(configDir ?? '').trim();
  return dir ? `${dir.replace(/\/+$/, '')}/${ANNOUNCEMENT_SEEN_FILE}` : '';
}

/** 文件内容 → 已读 id 列表（坏内容一律当空，去重，最多留最近 50 条） */
export function parseAnnouncementSeenIds(raw: unknown): string[] {
  let doc: unknown = raw;
  if (typeof raw === 'string') {
    try {
      doc = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  const ids = (doc as { ids?: unknown } | null)?.ids;
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  for (const x of ids) {
    if (typeof x !== 'string') continue;
    const id = x.trim();
    if (!id || out.includes(id)) continue;
    out.push(id);
  }
  return out.length > ANNOUNCEMENT_SEEN_MAX ? out.slice(out.length - ANNOUNCEMENT_SEEN_MAX) : out;
}

/** 追加一条已读（去重后放末尾，超出 50 条丢最前面的） */
export function addAnnouncementSeenId(ids: readonly string[], id: string): string[] {
  const next = ids.filter((x) => x !== id);
  next.push(id);
  return next.length > ANNOUNCEMENT_SEEN_MAX ? next.slice(next.length - ANNOUNCEMENT_SEEN_MAX) : next;
}

/** 从 Obsidian App 拼出环境；拿不到 vault / adapter 返回 null */
function seenEnv(app: { vault?: { configDir?: unknown; adapter?: AnnouncementSeenAdapter } } | null | undefined): AnnouncementSeenEnv | null {
  const vault = app?.vault;
  if (!vault?.adapter) return null;
  return { configDir: typeof vault.configDir === 'string' ? vault.configDir : '', adapter: vault.adapter };
}

/** 读共用已读列表；任何失败 → 空数组 */
export async function readAnnouncementSeenApp(app: Parameters<typeof seenEnv>[0]): Promise<string[]> {
  const env = seenEnv(app);
  return env ? readAnnouncementSeen(env) : [];
}

/** 记一条已读；写失败静默 */
export async function markAnnouncementSeenApp(app: Parameters<typeof seenEnv>[0], id: string): Promise<void> {
  const env = seenEnv(app);
  if (env) await markAnnouncementSeen(env, id);
}

/** 读共用已读列表；任何失败 → 空数组 */
export async function readAnnouncementSeen(env: AnnouncementSeenEnv): Promise<string[]> {
  const path = announcementSeenPath(env.configDir);
  if (!path) return [];
  try {
    if (!(await env.adapter.exists(path))) return [];
    return parseAnnouncementSeenIds(await env.adapter.read(path));
  } catch {
    return [];
  }
}

/** 记一条已读；写失败静默（调用方自己的兜底记录照旧写） */
export async function markAnnouncementSeen(env: AnnouncementSeenEnv, id: string): Promise<void> {
  const path = announcementSeenPath(env.configDir);
  if (!path || !id) return;
  try {
    const cur = await readAnnouncementSeen(env);
    await env.adapter.write(path, JSON.stringify({ ids: addAnnouncementSeenId(cur, id) }));
  } catch {
    /* 写不进去不拦弹窗 */
  }
}
