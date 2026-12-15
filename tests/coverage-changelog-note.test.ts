// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const modalState = vi.hoisted(() => ({ popup: null as HTMLElement | null }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: { content: string; onClose?: () => void }) => {
    const popup = document.createElement('div');
    popup.className = 'popup';
    popup.innerHTML = o.content;
    const mask = document.createElement('div');
    mask.className = 'bzs-chgn-mask';
    document.body.append(mask, popup);
    const close = vi.fn(() => { popup.remove(); mask.remove(); o.onClose?.(); });
    modalState.popup = popup;
    return { popup, mask, close };
  },
}));

const links = vi.hoisted(() => ({ ext: vi.fn(), video: vi.fn(), qq: vi.fn() }));
vi.mock('../src/review/ui/links-bridge', () => ({
  openExternalUrl: (u: string) => links.ext(u),
  openVideoTutorial: () => links.video(),
  copyReviewGroupId: () => links.qq(),
  REVIEW_REPO_URL: 'https://github.com/x/y',
  currentQqGroupNumber: () => '123456',
}));
const support = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../src/review/ui/support-dialog', () => ({ openSupportDialog: () => support.fn() }));
const patronState = vi.hoisted(() => ({ names: [] as string[], cb: null as null | (() => void) }));
vi.mock('../src/review/ui/patrons', () => ({
  currentPatrons: () => patronState.names,
  onPatronsChange: (cb: () => void) => { patronState.cb = cb; return () => { patronState.cb = null; }; },
  refreshPatrons: vi.fn(async () => {}),
}));
const bzr = vi.hoisted(() => ({ data: null as unknown }));
vi.mock('../src/review/ui/bzr-data', () => ({
  currentBzrData: () => bzr.data,
  activePurchaseUrl: () => 'https://buy',
  safeFeedbackUrl: (u: string) => u || '',
}));

import { activeIndex, changelogNoteHtml, openChangelogNote, resolveConfirmTarget, setChangelogDataForTests } from '../src/review/ui/changelog-note';

const entry = (text: string, extra: Record<string, unknown> = {}) => ({
  domain: { zh: '复习', en: 'Review' },
  text: { zh: text, en: text },
  ...extra,
});

const release = (version: string, date: string, extra: Record<string, unknown> = {}) => ({
  version,
  date,
  added: [entry('新功能', { issue: 12, qq: 'https://pd.qq.com/s/x' })],
  improved: [entry('优化')],
  fixed: [entry('修复')],
  ...extra,
});

beforeEach(() => {
  document.body.innerHTML = '';
  links.ext.mockReset();
  links.video.mockReset();
  links.qq.mockReset();
  support.fn.mockReset();
  patronState.names = ['甲', '乙'];
  patronState.cb = null;
  bzr.data = null;
  setChangelogDataForTests(null);
  vi.stubGlobal('open', vi.fn());
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 0; });
});

describe('更新日志渲染', () => {
  it('桌面/手机双份标记、版本切换数据、统计、外链与空态', () => {
    const html = changelogNoteHtml([release('1.2.0', '2026-12-01'), release('1.1.0', '2026-11-01')], '1.1.0');
    expect(html).toContain('data-view="log"');
    expect(html).toContain('bzs-chgn-m');
    expect(html).toContain('1.1.0');
    expect(html).toContain('issues/12');
    expect(html).toContain('+2');
    expect(html).toContain('bzs-chgn-v');
  });

  it('无有效版本返回空串、在线版本覆盖内置并排序', () => {
    expect(changelogNoteHtml([])).toBe('');
    expect(changelogNoteHtml([{ version: '', added: [] }] as never)).toBe('');
    const online = { reviewChangelog: [release('1.3.0', '2026-12-10')] };
    setChangelogDataForTests(online as never);
    const html = changelogNoteHtml([release('1.2.0', '2026-12-01')]);
    expect(html).toContain('1.3.0');
    expect(html).toContain('1.2.0');
  });

  it('activeIndex 处理空表、无目标、命中', () => {
    expect(activeIndex([])).toBe(0);
    const list = [release('1.2.0', 'x'), release('1.1.0', 'y')];
    expect(activeIndex(list)).toBe(0);
    expect(activeIndex(list, 'v1.1.0')).toBe(1);
    expect(activeIndex(list, '9')).toBe(0);
  });

  it('确认跳转目标兜底', () => {
    expect(resolveConfirmTarget('buy', null)).toBe('https://buy');
    expect(resolveConfirmTarget('support', null)).toBeTruthy();
    expect(resolveConfirmTarget('support', { links: { support: 'https://s' } } as never)).toBe('https://s');
  });
});

describe('打开更新日志', () => {
  it('切版本、关闭、链接、支持与统计确认', () => {
    const h = openChangelogNote([release('1.2.0', '2026-12-01'), release('1.1.0', '2026-11-01')], '1.2.0');
    const popup = modalState.popup!;
    popup.querySelector<HTMLElement>('[data-i="1"]')!.click();
    expect(popup.querySelector('.bzs-chgn-hd')?.textContent).toContain('1.1.0');

    popup.querySelector<HTMLElement>('[data-act="chgnrepo"]')!.click();
    expect(window.open).toHaveBeenCalled();
    popup.querySelector<HTMLElement>('[data-role="chgnsupport"]')!.click();
    expect(support.fn).toHaveBeenCalled();

    popup.querySelector<HTMLElement>('[data-stat="reward"]')!.click();
    expect(support.fn).toHaveBeenCalledTimes(2);
    popup.querySelector<HTMLElement>('[data-stat="pro"]')!.click();
    const confirm = document.querySelector<HTMLElement>('[data-confirm]')!;
    expect(confirm.hasAttribute('hidden')).toBe(false);
    confirm.querySelector<HTMLElement>('[data-confirm-ok]')!.click();
    expect(links.ext).toHaveBeenCalledWith('https://buy');

    popup.querySelector<HTMLElement>('[data-stat="patrons"]')!.click();
    document.querySelector<HTMLElement>('[data-confirm-cancel]')!.click();
    expect(document.querySelector<HTMLElement>('[data-confirm]')!.hasAttribute('hidden')).toBe(true);

    popup.querySelector<HTMLElement>('.bzs-chgn-close')!.click();
    expect(popup.isConnected).toBe(false);
    h.close();
  });

  it('名单异步更新页脚角标、无版本返回空句柄', () => {
    const empty = openChangelogNote([]);
    empty.close();
    openChangelogNote([release('1.0.0', '2026-01-01')]);
    const popup = modalState.popup!;
    const btn = popup.querySelector<HTMLElement>('[data-role="chgnsupport"]')!;
    expect(btn.textContent).toContain('+2');
    patronState.names = [];
    patronState.cb?.();
    expect(btn.querySelector('.bzs-chgn-count')).toBeNull();
    patronState.names = Array.from({ length: 120 }, (_, i) => String(i));
    patronState.cb?.();
    expect(btn.textContent).toContain('+99+');
  });
});