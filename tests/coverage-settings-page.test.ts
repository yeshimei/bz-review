// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a) }));
const license = { paid: true, name: '包仔', tier: 'pro' };
vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getLicenseState: () => license,
    isPaid: () => license.paid,
    licenseTierText: () => (license.paid ? '高级版' : '免费版'),
    currentLicenseCode: () => '',
  };
});
vi.mock('../src/review/ui/bzr-data', () => ({ currentQqGroupNumber: () => '123456' }));
const ext = vi.fn();
const video = vi.fn();
vi.mock('../src/review/ui/links-bridge', () => ({
  openExternalUrl: (...a: unknown[]) => ext(...a), openVideoTutorial: () => video(), REVIEW_REPO_URL: 'https://x',
}));
const hotkey = vi.fn();
vi.mock('../src/core/hotkeys', () => ({
  openHotkeySettings: (...a: unknown[]) => hotkey(...a),
  readHotkeys: (_app: unknown, rows: Array<{ id: string; label: string }>) => rows.map((r, i) => ({ ...r, keys: i === 0 ? ['Ctrl+P'] : [] })),
}));
vi.mock('../src/core/plugin-market', () => ({ openPluginMarket: vi.fn(), watchPluginAppear: () => vi.fn() }));
const readerState = vi.fn(async () => ({ installed: false, enabled: false, broken: false, version: '' }));
const enableReader = vi.fn(async () => true);
const openShelf = vi.fn(() => true);
vi.mock('../src/core/reader-install', () => ({
  READER_PLUGIN_ID: 'bz-reader',
  enableReaderPlugin: (...a: unknown[]) => enableReader(...a),
  openReaderShelf: (...a: unknown[]) => openShelf(...a),
  readReaderInstall: (...a: unknown[]) => readerState(...a),
}));
const copyGroup = vi.fn();
vi.mock('../src/review/ui/group-bridge', () => ({ copyReviewGroupId: (...a: unknown[]) => copyGroup(...a) }));
const support = vi.fn();
vi.mock('../src/review/ui/support-dialog', () => ({ openSupportDialog: () => support() }));
vi.mock('../src/review/ui/changelog-note', () => ({ openChangelogNote: vi.fn() }));
vi.mock('../src/review/ui/changelog-bridge', () => ({ REVIEW_RELEASES: [] }));
vi.mock('../src/review/ui/patrons', () => ({ refreshPatrons: vi.fn() }));
vi.mock('../src/review/ui/bzr-data', () => ({ currentQqGroupNumber: () => '123456', refreshBzrData: vi.fn() }));

import { renderReviewSettingsPage } from '../src/review/ui/settings-page';
import { setSettingsProvider } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';

const dm = { loadItems: async () => [] } as never;

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 30));
  await Promise.resolve();
};

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  ext.mockReset();
  video.mockReset();
  hotkey.mockReset();
  copyGroup.mockReset();
  support.mockReset();
  readerState.mockReset().mockResolvedValue({ installed: false, enabled: false, broken: false, version: '' });
  enableReader.mockReset().mockResolvedValue(true);
  openShelf.mockReset().mockReturnValue(true);
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, aiProvider: 'deepseek' }));
});

describe('复习设置页 · 骨架与交互', () => {
  it('渲染折叠组、插件未装态与快捷键', async () => {
    const c = createDiv();
    document.body.appendChild(c);
    await renderReviewSettingsPage(c, { app: {} as never, dataManager: dm });
    expect(c.classList.contains('bzs-set-page')).toBe(true);
    expect(c.querySelectorAll('.bzs-setgrp').length).toBeGreaterThan(3);
    expect(c.textContent).toContain('快捷键');
    expect(c.textContent).toContain('Ctrl+P');
    expect(c.querySelector('#bz-set-plugins')).toBeTruthy();
  });

  it('点击组头开合、键盘 Enter 也能开合', async () => {
    const c = createDiv();
    document.body.appendChild(c);
    await renderReviewSettingsPage(c, { app: {} as never, dataManager: dm });
    const head = c.querySelector<HTMLElement>('.bzs-foldhead')!;
    head.click();
    expect(head.closest('.bzs-setgrp')?.classList.contains('is-open')).toBe(true);
    head.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(head.getAttribute('aria-expanded')).toBe('false');
    head.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(head.getAttribute('aria-expanded')).toBe('true');
  });

  it('品牌头出口与快捷键行', async () => {
    const c = createDiv();
    document.body.appendChild(c);
    await renderReviewSettingsPage(c, { app: {} as never, dataManager: dm });
    c.querySelector<HTMLElement>('[data-act="aboutgithub"]')!.click();
    expect(ext).toHaveBeenCalled();
    const vid = c.querySelector<HTMLElement>('[data-act="aboutvideo"]');
    vid?.click();
    if (vid) expect(video).toHaveBeenCalled();
    const copy = c.querySelector<HTMLElement>('[data-act="copygroup"]');
    copy?.click();
    if (copy) expect(copyGroup).toHaveBeenCalled();
    const sup = c.querySelector<HTMLElement>('[data-act="support"]');
    sup?.click();
    await flush();
    if (sup) expect(support).toHaveBeenCalled();
    c.querySelector<HTMLElement>('[data-hotkey]')!.click();
    expect(hotkey).toHaveBeenCalled();
  });

  it('插件安装 / 打开书架 / 启用三条动作', async () => {
    const c = createDiv();
    document.body.appendChild(c);
    await renderReviewSettingsPage(c, { app: {} as never, dataManager: dm });
    c.querySelector<HTMLElement>('[data-act="readerinstall"]')?.click();
    if (c.querySelector('[data-act="readerinstall"]')) expect(noticeFn).toHaveBeenCalled();

    readerState.mockResolvedValue({ installed: true, enabled: true, broken: false, version: '1' });
    const cOpen = createDiv();
    document.body.appendChild(cOpen);
    await renderReviewSettingsPage(cOpen, { app: {} as never, dataManager: dm });
    cOpen.querySelector<HTMLElement>('[data-act="readeropen"]')?.click();
    expect(openShelf).toHaveBeenCalled();

    readerState.mockResolvedValue({ installed: true, enabled: false, broken: false, version: '1' });
    const c2 = createDiv();
    document.body.appendChild(c2);
    await renderReviewSettingsPage(c2, { app: {} as never, dataManager: dm });
    const enable = c2.querySelector<HTMLElement>('[data-act="readerenable"]');
    if (enable) {
      enable.click();
      await flush();
      expect(enableReader).toHaveBeenCalled();
      expect(noticeFn).toHaveBeenCalled();
    }
  });

  it('授权变化重画品牌头，change 后刷新摘要', async () => {
    const c = createDiv();
    document.body.appendChild(c);
    await renderReviewSettingsPage(c, { app: {} as never, dataManager: dm });
    license.paid = false;
    c.dispatchEvent(new Event('bz-review:license-changed'));
    expect(c.textContent).toContain('免费');
    license.paid = true;
    c.dispatchEvent(new Event('change'));
    await flush();
    expect(c.querySelector('.bzs-foldsum')).toBeTruthy();
  });

  it('容器未连接时提前返回', async () => {
    const c = createDiv();
    await renderReviewSettingsPage(c, { app: {} as never, dataManager: dm });
    expect(c.childElementCount).toBe(0);
  });
});