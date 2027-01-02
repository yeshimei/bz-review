// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/i18n/strings';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a) }));
vi.mock('../src/core/ui/autolist', () => ({ AutoList: class { destroy = vi.fn(); } }));
vi.mock('../src/data/entitlement', () => ({
  isPaid: () => false,
  batchQuota: () => ({ overLimit: true }),
  PURCHASE_URL: 'https://buy.cn',
  PURCHASE_URL_INTL: 'https://buy',
}));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: any) => {
    const popup = document.createElement('div');
    popup.innerHTML = o.content;
    document.body.appendChild(popup);
    return { popup, close: vi.fn(() => { popup.remove(); o.onClose?.(); }) };
  },
}));
const pkg = vi.hoisted(() => ({ media: new Map([['x.png', new Uint8Array([1])]]) }));
const readPkg = vi.fn(async () => pkg);
vi.mock('../src/review/apkg-package', () => ({
  ApkgError: class ApkgError extends Error {},
  readApkgPackage: (...a: unknown[]) => readPkg(),
  readApkgMedia: async () => new Uint8Array([1]),
}));
const col = vi.hoisted(() => ({
  decks: [{ id: 1, name: '牌组一', count: 1 }],
  notes: [{ deckId: 1, cards: [{ cid: 1 }] }],
  revlog: [],
  stats: { cards: 1, notes: 1, history: 1, scheduledCards: 1, maskImages: 1, maskRegions: 1, images: 1, refs: 1, audios: 0, emptySvg: 0, svgs: 0, approxRegions: 0 },
}));
vi.mock('../src/review/apkg-model', () => ({
  readApkgCollection: () => col,
  loadApkgMasks: async () => undefined,
  computeApkgStats: () => col.stats,
  buildApkgCards: () => [{ card: { key: 'k1', text: 'q' }, syntax: 'qa', mediaRefs: ['x.png'], schedule: { due: 1 } }],
  attachApkgMedia: vi.fn(),
}));
vi.mock('../src/review/anki-media', () => ({
  ankiMediaDir: () => 'anki-media',
  chooseApkgMediaTarget: async () => ({ target: 'anki-media/x.png', reuse: false }),
}));
vi.mock('../src/review/data', () => ({ planCounts: () => ({}) }));

import { apkgErrorMessage, openSetup, startApkgImport } from '../src/review/apkg-import-ui';

const app = {
  vault: { adapter: {
    list: async () => ({ files: [] }), exists: async () => true, mkdir: async () => undefined,
    writeBinary: async () => undefined, readBinary: async () => new ArrayBuffer(1),
  } },
} as never;
const dm = { loadItems: async () => [], addCards: vi.fn(async () => ({ added: 1, skipped: 0, rejected: 0, keys: ['k1'], overLimitMessage: '超额' })) } as never;

const flush = async (ms = 30): Promise<void> => {
  await new Promise((r) => setTimeout(r, ms));
  await Promise.resolve();
};
const act = (name: string): HTMLElement | undefined => Array.from(document.querySelectorAll<HTMLElement>('[data-act]')).find((e) => e.dataset.act === name);
const actValue = (name: string, value: string): HTMLElement | undefined => Array.from(document.querySelectorAll<HTMLElement>(`[data-act="${name}"]`)).find((e) => e.dataset.value === value);

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  readPkg.mockClear();
  (dm as any).addCards.mockClear();
});

describe('APKG 导入 · 设置屏', () => {
  it('渲染牌组、设置卡与估算数量', async () => {
    await startApkgImport(app, dm, { name: 'deck.apkg', bytes: new Uint8Array([1]) });
    expect(document.body.textContent).toContain('牌组一');
    expect(document.body.textContent).toContain('APKG');
    expect(act('apkg-next')?.textContent).toContain('1');
  });

  it('勾选/全选、遮罩、进度、归属与合并名', async () => {
    await startApkgImport(app, dm, { name: 'deck.apkg', bytes: new Uint8Array([1]) });
    const deck = document.querySelector<HTMLInputElement>('input[data-act="apkg-deck"]')!;
    deck.checked = false;
    deck.dispatchEvent(new Event('change', { bubbles: true }));
    expect(act('apkg-next')?.hasAttribute('disabled')).toBe(true);
    act('apkg-all')?.click();
    expect(act('apkg-next')?.hasAttribute('disabled')).toBe(false);
    actValue('apkg-mask', 'drop')?.click();
    actValue('apkg-progress', 'drop')?.click();
    actValue('apkg-place', 'merge')?.click();
    const merge = document.querySelector<HTMLInputElement>('[data-act="apkg-merge"]')!;
    merge.value = '合并组';
    merge.dispatchEvent(new Event('input', { bubbles: true }));
    actValue('apkg-place', 'original')?.click();
    actValue('apkg-place', 'merge')?.click();
    expect(document.querySelector<HTMLInputElement>('[data-act="apkg-merge"]')?.value).toBe('合并组');
  });

  it('空选择 / 无卡 / 合并名为空都拦下', async () => {
    const st: any = {
      app, dm, pkg: { media: new Map(), collection: '' } as any, col, name: 'x', selected: new Set(),
      keepMasks: false, keepProgress: false, placement: 'original', mergeName: '',
    };
    openSetup(st);
    act('apkg-next')?.removeAttribute('disabled');
    act('apkg-next')?.click();
    expect(noticeFn).toHaveBeenCalled();
    st.selected = new Set([1]);
    st.col = { ...col, notes: [] };
    openSetup(st);
    act('apkg-next')?.removeAttribute('disabled');
    act('apkg-next')?.click();
    expect(noticeFn).toHaveBeenCalled();
  });

  it('取消关闭设置屏', async () => {
    await startApkgImport(app, dm, { name: 'deck.apkg', bytes: new Uint8Array([1]) });
    act('apkg-cancel')?.click();
    expect(document.body.textContent).not.toContain('APKG');
  });
});

describe('APKG 导入 · 预览与写盘', () => {
  it('下一步进预览、返回设置、再进并确认', async () => {
    await startApkgImport(app, dm, { name: 'deck.apkg', bytes: new Uint8Array([1]) });
    act('apkg-next')?.click();
    await flush();
    expect(act('apkg-confirm')).toBeTruthy();
    act('apkg-back')?.click();
    expect(document.body.textContent).toContain('牌组一');
    act('apkg-next')?.click();
    await flush();
    act('apkg-confirm')?.click();
    await flush(60);
    expect((dm as any).addCards).toHaveBeenCalled();
    expect(document.body.textContent).toContain('完成');
    act('apkg-done')?.click();
    await flush(300);
  });

  it('勾并名后预览显示合并牌组', async () => {
    await startApkgImport(app, dm, { name: 'deck.apkg', bytes: new Uint8Array([1]) });
    actValue('apkg-place', 'merge')?.click();
    const merge = document.querySelector<HTMLInputElement>('[data-act="apkg-merge"]')!;
    merge.value = '合并组';
    merge.dispatchEvent(new Event('input', { bubbles: true }));
    act('apkg-next')?.click();
    await flush();
    expect(document.body.textContent).toContain('合并组');
  });

  it('读包失败与空包给出提示', async () => {
    readPkg.mockRejectedValueOnce(new Error('坏包'));
    await startApkgImport(app, dm, { name: 'deck.apkg', bytes: new Uint8Array([1]) });
    expect(noticeFn).toHaveBeenCalled();
    const saved = col.notes;
    col.notes = [];
    await startApkgImport(app, dm, { name: 'empty.apkg', bytes: new Uint8Array([1]) });
    expect(noticeFn).toHaveBeenCalled();
    col.notes = saved;
  });

  it('错误文案兜底', () => {
    expect(apkgErrorMessage(new Error('x'))).toBe(t('apkg.readFailed'));
    expect(apkgErrorMessage('s')).toBeTypeOf('string');
  });
});