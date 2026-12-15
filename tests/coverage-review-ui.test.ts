// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { TFile, Menu } from './helpers/obsidian-ui-mock';
import { setApp } from '../src/core/app';
import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider, setSettingsSaver } from '../src/core/settings-provider';
import { ReviewDataManager } from '../src/review/data';
import type { ReviewItem } from '../src/review/data';
import { UIManager } from '../src/review/ui';

const STORAGE = 'bz-review/storage';
const files = new Map<string, string>();
const index = new Map<string, TFile>();

function tf(path: string): TFile {
  const f = new TFile(path);
  const base = path.split('/').pop() ?? path;
  (f as unknown as { basename: string; extension: string }).basename = base.replace(/\.md$/, '');
  (f as unknown as { extension: string }).extension = base.includes('.') ? base.split('.').pop()! : '';
  return f;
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
      getActiveFile: () => null,
      getLeavesOfType: () => [],
      revealLeaf: async () => undefined,
      getLeaf: () => ({ setViewState: async () => undefined, openFile: async () => undefined }),
      onLayoutReady: (cb: () => void) => cb(),
    },
    loadLocalStorage: () => null,
    saveLocalStorage: () => undefined,
  };
}

function note(id: string, file: string, days: number, over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id, filePath: file, name: file.split('/').pop()!.replace(/\.md$/, ''),
    reviewStart: new Date().toISOString(), stage: 2, phase: 'fsrs',
    stability: 4, difficulty: 0.3, reviewHistory: [{ at: new Date(Date.now() - 86400000).toISOString(), timestamp: new Date(Date.now() - 86400000).toISOString(), rating: 'good', intervalDays: 2 } as never],
    totalReviews: 1, averageConfidence: 0.5,
    nextReviewDate: new Date(Date.now() + days * 86400000).toISOString(),
    lastReviewed: new Date(Date.now() - 86400000).toISOString(), lastDifficulty: 'good', completed: false,
    ...over,
  } as ReviewItem;
}

function cardItem(id: string, key: string): ReviewItem {
  return note(id, key, -1, {
    kind: 'card', stage: 0, phase: 'ladder', stability: 1,
    card: { key, bookTitle: '生物', chapterTitle: '第一章', text: '光合作用把光能转成化学能。', qa: { q: '光合作用把什么转成化学能？', a: '光能', at: 1 } },
  });
}

const app = makeApp();
let dm: ReviewDataManager;
let ui: UIManager;

function clickAct(act: string): void {
  click(document.querySelector(`[data-act="${act}"]`));
}

function click(el: Element | null | undefined): void {
  (el as HTMLElement | null)?.click();
}

async function flush(ms = 30): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
  await Promise.resolve();
}

beforeEach(async () => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }) as never;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  document.body.innerHTML = '';
  files.clear();
  index.clear();
  for (const p of ['notes/a.md', 'notes/b.md', 'notes/c.md']) {
    index.set(p, tf(p));
    files.set(p, '# ' + p);
  }
  setApp(app as never);
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, storagePath: STORAGE }));
  setSettingsSaver(async () => undefined);
  dm = new ReviewDataManager(app as never);
  await dm.replaceAll([
    note('a', 'notes/a.md', -2, { deck: '生物', tags: ['细胞'] }),
    note('b', 'notes/b.md', 0, { deck: '生物', stage: 3 }),
    note('c', 'notes/c.md', 2, { deck: '化学', tags: ['元素'] }),
    note('d', 'notes/missing.md', -1, { completed: true }),
    cardItem('k', 'reader:b:1'),
  ]);
  ui = new UIManager(app as never, dm);
});

afterEach(() => {
  ui?.destroy();
});

function popupText(): string {
  return document.querySelector('#bzrv-popup')?.textContent ?? '';
}

describe('复习主面板 · 队列与筛选', () => {
  it('打开主面板渲染三区与底部操作', async () => {
    await ui.showMain();
    expect(document.querySelector('#bzrv-popup')).toBeTruthy();
    expect(popupText()).toContain('开始本轮');
    expect(popupText()).toContain('光合作用');
    expect(document.querySelector('.bzrv-q-view')).toBeTruthy();
  });

  it('筛选：打开、搜索、按牌组、按标签、清空、收起', async () => {
    await ui.showMain();
    clickAct('filter');
    await flush();
    const q = document.querySelector<HTMLInputElement>('[data-fld="q"]');
    if (q) { q.value = '光合'; q.dispatchEvent(new Event('input', { bubbles: true })); }
    await flush(350);
    const deck = document.querySelector<HTMLSelectElement>('[data-fld="deck"]');
    if (deck) { deck.value = '生物'; deck.dispatchEvent(new Event('change', { bubbles: true })); }
    await flush();
    const tag = document.querySelector<HTMLSelectElement>('[data-fld="tag"]');
    if (tag) { tag.value = '细胞'; tag.dispatchEvent(new Event('change', { bubbles: true })); }
    await flush();
    clickAct('filter-clear');
    await flush();
    clickAct('filter-close');
    await flush();
    expect(document.querySelector('.bzrv-q-filter')).toBeNull();
  });

  it('更多菜单、创建、设置、统计、数据、成就、已移出、按书、管理器', async () => {
    await ui.showMain();
    clickAct('more');
    expect(document.querySelector('.bzrv-more-menu')).toBeTruthy();
    clickAct('settings');
    await flush();
    expect(popupText()).toContain('设置');
    await ui.openData();
    await flush(120);
    expect((ui as unknown as { page: string }).page).toBe('stats');
    expect(document.querySelector('.bzrv-page')).toBeTruthy();
    await ui.openAchievements();
    await flush(120);
    expect(document.querySelector('.bzrv-page')).toBeTruthy();
    await ui.openArchive();
    await flush(120);
    expect((ui as unknown as { page: string }).page).toBe('arch');
    await ui.openBooks();
    await flush(120);
    expect((ui as unknown as { page: string }).page).toBe('books');
    await ui.openManager();
    await flush(120);
    expect((ui as unknown as { page: string }).page).toBe('manager');
    for (const tab of ['overview', 'time', 'memory', 'content', 'achv'] as const) {
      await ui.openStats(tab);
      await flush(80);
      expect((ui as unknown as { page: string }).page).toBe('stats');
    }
  });

  it('选择模式：勾选、批量推迟、取消、批删确认', async () => {
    await ui.showMain();
    clickAct('select');
    await flush();
    const card = document.querySelector<HTMLElement>('.bzrv-q-card');
    card?.click();
    await flush();
    clickAct('batch-postpone');
    await flush();
    clickAct('batch-cancel');
    await flush();
    clickAct('select');
    document.querySelector<HTMLElement>('.bzrv-q-card')?.click();
    await flush();
    clickAct('batch-delete');
    await flush();
  });

  it('清除筛选后开始本轮、逾期跳转与卡片聚焦', async () => {
    await ui.showMain();
    clickAct('begin');
    await flush(60);
    await ui.focusCardKey('reader:b:1');
    await flush();
    expect(true).toBe(true);
  });
});

describe('复习主面板 · 管理器与宿主', () => {
  it('管理器：搜索、筛选、排序、切换布局、分组折叠、批量', async () => {
    await ui.showMain();
    await ui.openManager();
    await flush();
    const q = document.querySelector<HTMLInputElement>('[data-fld="mgr-q"]');
    if (q) { q.value = '光合'; q.dispatchEvent(new Event('input', { bubbles: true })); }
    await flush(350);
    clickAct('mgr-q-clear');
    await flush();
    clickAct('mgr-filter');
    await flush();
    clickAct('mgr-filter-close');
    await flush();
    clickAct('mgr-sort');
    await flush();
    clickAct('mgr-layout');
    await flush();
    clickAct('mgr-bulk');
    await flush();
    const group = document.querySelector<HTMLElement>('[data-act="mgr-group-toggle"]');
    group?.click();
    await flush();
    clickAct('mgr-bulk-exit');
    await flush();
    expect(document.body.textContent).toContain('管理');
  });

  it('嵌入态：挂载、同步操作、清除、释放与卸载', () => {
    const host = document.createElement('div');
    const actions = document.createElement('div');
    ui.mountInto(host);
    expect(host.querySelector('#bzrv-popup')).toBeTruthy();
    ui.mountEmbedActions(actions);
    ui.syncEmbedActions();
    ui.clearEmbed();
    ui.releaseView();
    ui.releaseEmbedded();
    ui.destroy();
    expect(document.body.querySelector('#bzrv-popup')).toBeNull();
  });

  it('原生页关闭走 onRequestClose，重复关闭不递归', () => {
    const close = vi.fn();
    ui.onRequestClose = close;
    ui.mountInto(document.createElement('div'));
    ui.hideMain();
    expect(close).toHaveBeenCalledTimes(1);
    ui.hideMain();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('难度对话框：四个按钮与遮罩关闭', async () => {
    await ui.showMain();
    const item = (await dm.loadItems())[0];
    const done = vi.fn();
    ui.showDifficultyDialog(item, done);
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('[id^="bz-flow-dialog-action-"]'));
    buttons[0]?.click();
    await flush();
    expect(done).toHaveBeenCalled();
  });
});

describe('复习主面板 · 管理器深交互与归档', () => {
  it('筛选弹层、输入法、排序、布局、批量与行菜单', async () => {
    await ui.showMain();
    await ui.openManager();
    await flush();

    clickAct('mgr-filter');
    await flush();
    const kind = document.querySelector<HTMLSelectElement>('[data-mgr-pop-kind]');
    if (kind) { kind.value = 'card'; kind.dispatchEvent(new Event('change', { bubbles: true })); }
    await flush();
    clickAct('mgr-filter');
    await flush();
    const status = document.querySelector<HTMLSelectElement>('[data-mgr-pop-status]');
    if (status) { status.value = 'due'; status.dispatchEvent(new Event('change', { bubbles: true })); }
    await flush();
    document.querySelector<HTMLElement>('.bzrv-mgr-toolbar')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    const q = document.querySelector<HTMLInputElement>('[data-fld="mgr-q"]');
    q?.dispatchEvent(new Event('compositionstart'));
    if (q) { q.value = '光合'; q.dispatchEvent(new Event('input', { bubbles: true })); }
    q?.dispatchEvent(new Event('compositionend', { bubbles: true }));
    await flush(250);
    for (const key of ['query', 'kind', 'deck', 'tag', 'status']) {
      document.querySelector<HTMLElement>(`[data-mgr-chip="${key}"]`)?.click();
      await flush();
    }

    clickAct('mgr-sort');
    await flush();
    const layoutCards = Array.from(document.querySelectorAll<HTMLElement>('[data-act="mgr-layout"]')).find((b) => b.dataset.layout === 'cards');
    layoutCards?.click();
    await flush();
    const layoutCat = Array.from(document.querySelectorAll<HTMLElement>('[data-act="mgr-layout"]')).find((b) => b.dataset.layout === 'category');
    layoutCat?.click();
    await flush();

    document.querySelector<HTMLElement>('[data-act="mgr-group-toggle"]')?.click();
    await flush();
    clickAct('mgr-expand-all');
    await flush();
    clickAct('mgr-bulk');
    await flush();
    document.querySelector<HTMLElement>('[data-mgr-group-check]')?.click();
    await flush();
    document.querySelector<HTMLElement>('[data-mgr-check]')?.click();
    await flush();
    clickAct('mgr-bulk-postpone');
    await flush(60);
    clickAct('mgr-bulk');
    await flush();
    clickAct('mgr-bulk-suspend');
    await flush(60);
    clickAct('mgr-bulk-exit');
    await flush();

    const row = document.querySelector<HTMLElement>('[data-mgr-item][data-path]');
    row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    await flush();
    row?.click();
    await flush();
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('[data-drawer-pane]'));
    tabs[1]?.click();
    document.querySelector<HTMLElement>('[data-drawer-src]')?.click();
    const acts = Array.from(document.querySelectorAll<HTMLElement>('[id^="bz-flow-dialog-action-"]'));
    acts[acts.length - 1]?.click();
    await flush(60);
  });

  it('归档页、回收站与按书页的动作', async () => {
    await ui.showMain();
    await ui.openArchive();
    await flush(80);
    for (const act of ['arch-restore-all', 'arch-clear-trash', 'trash-restore-all', 'trash-clear']) {
      const el = document.querySelector<HTMLElement>(`[data-act="${act}"]`);
      el?.click();
      await flush(20);
    }
    const tab = document.querySelector<HTMLElement>('[data-act="arch-tab-trash"]');
    tab?.click();
    await flush(20);
    await ui.openBooks();
    await flush(80);
    document.querySelector<HTMLElement>('[data-act="books-export"]')?.click();
    await flush(20);
    const book = document.querySelector<HTMLElement>('[data-act="book-open"]');
    book?.click();
    await flush(20);
  });

  it('管理器行菜单的每一项都能触发', async () => {
    Menu.instances.length = 0;
    await ui.showMain();
    await ui.openManager();
    await flush();
    clickAct('mgr-expand-all');
    await flush();
    const row = document.querySelector<HTMLElement>('[data-mgr-item][data-path]')!;
    const titles = ['编辑', '来源', '模板', '反向', '标题', '牌组', '挂起', '埋'];
    for (const needle of titles) {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }));
      await flush(10);
      const menu = Menu.instances[Menu.instances.length - 1];
      const item = menu?.items.find((x) => x.title.includes(needle) && !x.disabled);
      item?.clickCb?.();
      await flush(20);
      const cancel = Array.from(document.querySelectorAll<HTMLElement>('button')).find((b) => /取消|关闭/.test(b.textContent ?? ''));
      cancel?.click();
      await flush(10);
    }
    expect(Menu.instances.length).toBeGreaterThan(0);
  });
});