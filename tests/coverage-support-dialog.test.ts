// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const ext = vi.fn();
vi.mock('../src/review/ui/links-bridge', () => ({ openExternalUrl: (...a: unknown[]) => ext(...a), REVIEW_REPO_URL: 'https://repo' }));
const patrons = vi.hoisted(() => ({ list: [] as any[], status: 'ready', render: null as null | (() => void) }));
vi.mock('../src/review/ui/patrons', () => ({
  currentPatrons: () => patrons.list,
  patronsStatus: () => patrons.status,
  refreshPatrons: vi.fn(async () => true),
  onPatronsChange: (cb: () => void) => { patrons.render = cb; return () => { patrons.render = null; }; },
}));
vi.mock('../src/review/ui/bzr-data', () => ({ activeSponsorUrl: () => 'https://sponsor' }));
vi.mock('../src/review/ui/theme-accent', () => ({ ACCENT_VAR: '--accent', shellAccentColor: () => '#123456' }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: any) => {
    const popup = document.createElement('div');
    popup.innerHTML = o.content;
    const mask = document.createElement('div');
    mask.className = 'mask';
    document.body.appendChild(mask);
    document.body.appendChild(popup);
    return { popup, mask, close: vi.fn(() => { popup.remove(); mask.remove(); o.onClose?.(); }) };
  },
}));

import { openSupportDialog, supportDialogHtml, supportListHtml } from '../src/review/ui/support-dialog';

beforeEach(() => {
  document.body.innerHTML = '';
  ext.mockReset();
  patrons.list = [];
  patrons.status = 'ready';
  patrons.render = null;
});

describe('支持作者弹窗', () => {
  it('名单三种空态与条目', () => {
    expect(supportListHtml([], 'loading')).toContain('加载');
    expect(supportListHtml([], 'failed')).toContain('重试');
    expect(supportListHtml([], 'ready')).toContain('还没有');
    const html = supportListHtml([
      { name: '包仔', amount: 'patron', date: '2026-01-01', message: '加油' },
      { name: '朋友', amount: 12, date: '2026-01-02' },
    ], 'ready');
    expect(html).toContain('包仔');
    expect(html).toContain('¥12');
    expect(html).toContain('加油');
  });

  it('正文包含码、出口、名单与关闭', () => {
    const html = supportDialogHtml([], 'code.png', 'failed');
    expect(html).toContain('code.png');
    expect(html).toContain('data-role="supsponsor"');
    expect(html).toContain('data-role="supstar"');
    expect(html).toContain('data-role="supretry"');
    expect(html).toContain('data-role="supdone"');
  });

  it('打开后点击赞助、Star、关闭、知道了', () => {
    const h = openSupportDialog();
    document.querySelector<HTMLElement>('[data-role="supsponsor"]')!.click();
    expect(ext).toHaveBeenCalledWith('https://sponsor');
    document.querySelector<HTMLElement>('[data-role="supstar"]')!.click();
    expect(ext).toHaveBeenCalledWith('https://repo');
    document.querySelector<HTMLElement>('[data-role="supdone"]')!.click();
    expect(document.querySelector('.bzs-sup')).toBeNull();
    h.close();
  });

  it('失败态重试后名单区更新', async () => {
    patrons.status = 'failed';
    openSupportDialog();
    const retry = document.querySelector<HTMLElement>('[data-role="supretry"]');
    patrons.list = [{ name: '新支持者', amount: 1, date: '2026-01-01' }];
    patrons.status = 'ready';
    retry?.click();
    await new Promise((r) => setTimeout(r, 10));
    patrons.render?.();
    expect(document.querySelector('[data-role="suplistbody"]')?.textContent).toContain('新支持者');
  });

  it('重复打开只保留一个；关闭后订阅解除', () => {
    const h1 = openSupportDialog();
    const h2 = openSupportDialog();
    expect(document.querySelectorAll('.bzs-sup').length).toBe(1);
    h2.close();
    expect(patrons.render).toBeNull();
    h1.close();
  });
});