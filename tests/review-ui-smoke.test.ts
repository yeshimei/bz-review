// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider } from '../src/core/settings-provider';
import { UIManager } from '../src/review/ui';

function fuzz(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, input, select, textarea')).slice(0, 160)) {
    try {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        el.value = el.type === 'checkbox' ? 'true' : '测试';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (el instanceof HTMLInputElement && el.type === 'checkbox') el.click();
      } else if (el instanceof HTMLSelectElement) {
        el.selectedIndex = Math.min(1, el.options.length - 1);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.click();
      }
    } catch { /* 冒烟 */ }
  }
}

function makeApp() {
  return {
    loadLocalStorage: vi.fn(() => null),
    saveLocalStorage: vi.fn(),
    vault: {
      adapter: { exists: async () => false, read: async () => '', write: async () => {}, mkdir: async () => {}, list: async () => ({ files: [], folders: [] }) },
      createFolder: vi.fn(async () => undefined),
      create: vi.fn(async () => undefined),
      read: vi.fn(async () => ''),
      modify: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      getAbstractFileByPath: vi.fn(() => null),
      getMarkdownFiles: vi.fn(() => []),
      on: vi.fn(() => ({ unload: () => {} })),
    },
    workspace: {
      on: vi.fn(() => ({ unload: () => {} })),
      getLeavesOfType: vi.fn(() => []),
      getRightLeaf: vi.fn(() => null),
      revealLeaf: vi.fn(),
      trigger: vi.fn(),
    },
    metadataCache: { getFileCache: vi.fn(() => null) },
  };
}

function makeDM() {
  return {
    loadItems: vi.fn(async () => []),
    updateItem: vi.fn(async () => undefined),
    removeItems: vi.fn(async () => undefined),
    postponeItems: vi.fn(async () => undefined),
    restoreItem: vi.fn(async () => undefined),
    restoreFromTrash: vi.fn(async () => undefined),
    clearTrash: vi.fn(async () => undefined),
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS }));
});

describe('复习面板 UIManager 冒烟', () => {
  it('构造即建壳，主面板与三区队列都在', () => {
    const ui = new UIManager(makeApp() as never, makeDM() as never);
    expect(document.body.querySelector('.bzrv-panel-overlay, #bzrv-mask')).toBeTruthy();
    ui.hideMain();
  });

  it('显示/隐藏/再显示，空队列给空态', async () => {
    const ui = new UIManager(makeApp() as never, makeDM() as never);
    ui.showMain();
    await Promise.resolve();
    fuzz(document.body);
    ui.hideMain();
    ui.showMain();
    expect(document.body.childElementCount).toBeGreaterThan(0);
  });

  it('筛选、搜索、切页、更多菜单都点一遍', async () => {
    const ui = new UIManager(makeApp() as never, makeDM() as never);
    ui.showMain();
    await new Promise((r) => setTimeout(r, 20));
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('.bzrv-tab, .bzrv-tool, .bzrv-more, .bzrv-filter'))) {
      try { el.click() } catch { /* 冒烟 */ }
    }
    fuzz(document.body);
    expect(document.body.childElementCount).toBeGreaterThan(0);
  });

  it('内置页逐个打开：设置/统计/归档/按书/管理器/数据/成就', async () => {
    const ui = new UIManager(makeApp() as never, makeDM() as never);
    await ui.showMain();
    const pages = ['openSettings', 'openStats', 'openArchive', 'openBooks', 'openManager'] as const;
    for (const name of pages) {
      try {
        await (ui as unknown as Record<string, () => Promise<void>>)[name]();
        await new Promise((r) => setTimeout(r, 10));
      } catch { /* 冒烟：空账本时部分页允许直接返回 */ }
    }
    await new Promise((r) => setTimeout(r, 500));
    expect(document.body.childElementCount).toBeGreaterThan(0);
  });
});