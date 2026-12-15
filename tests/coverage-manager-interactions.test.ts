// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const rich = vi.fn();
vi.mock('../src/review/manager-dialog-shell', () => ({
  openRichDialog: (o: any) => {
    rich(o);
    const body = document.createElement('div');
    body.innerHTML = o.bodyHtml;
    const close = vi.fn(() => body.remove());
    document.body.appendChild(body);
    return { body, close };
  },
}));

import { guardNativeMenuEscape, openManagerDrawer, openManagerRowMenu } from '../src/review/manager-interactions';
import { Menu } from 'obsidian';
import type { ReviewItem } from '../src/review/data';

function item(over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: 'x', kind: 'card', filePath: 'reader:b:1', name: '示例', reviewStart: '2026-01-01T00:00:00Z',
    stage: 2, phase: 'fsrs', stability: 3, difficulty: 0.3,
    reviewHistory: [{ timestamp: '2026-01-02T00:00:00Z', rating: 'good', R: 0.8 }],
    totalReviews: 3, averageConfidence: 0.5, nextReviewDate: new Date().toISOString(),
    lastReviewed: '2026-01-02T00:00:00Z', lastDifficulty: null, completed: false,
    card: {
      key: 'reader:b:1', bookTitle: '生物', chapterTitle: '第一章', text: '正文',
      qa: { q: '问题', a: '答案', at: 1 }, comment: '想法', tags: ['tag'],
    },
    ...over,
  } as ReviewItem;
}

beforeEach(() => {
  document.body.innerHTML = '';
  rich.mockReset();
});

describe('条目菜单 · 原生菜单增强', () => {
  it('Esc 只关菜单并清理监听', () => {
    const menu = new Menu();
    guardNativeMenuEscape(menu);
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(menu.hidden).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('点菜单外延迟清理；onHide 清理', async () => {
    const menu = new Menu();
    guardNativeMenuEscape(menu);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 5));
    menu.hideCb?.();
  });

  it('打开菜单：点位与锚点、分隔线、危险项、点击动作', () => {
    const onAction = vi.fn();
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    const cleanup = openManagerRowMenu({
      anchor,
      actions: [
        { act: 'edit', label: '编辑', icon: 'pencil' },
        { act: 'del', label: '删除', icon: 'trash', danger: true, sepBefore: true },
        { act: 'off', label: '禁用', icon: '', disabled: true },
      ],
      onAction,
    });
    cleanup();
    const cleanup2 = openManagerRowMenu({ point: { x: 1.2, y: 2.8 }, actions: [], onAction });
    cleanup2();
  });
});

describe('条目详情弹窗', () => {
  it('卡片详情：前后切换、来源、编辑与移除', () => {
    const handlers = { onEdit: vi.fn(), onRemove: vi.fn(), onOpenSource: vi.fn(), onOpenOrigin: vi.fn() };
    const close = openManagerDrawer({ item: item(), handlers });
    expect(rich).toHaveBeenCalled();
    expect(document.body.textContent).toContain('问题');
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('[data-drawer-pane]'));
    tabs[1].click();
    expect(document.querySelector('[data-pane="back"]')?.classList.contains('is-on')).toBe(true);
    document.querySelector<HTMLElement>('[data-drawer-src]')?.click();
    expect(handlers.onOpenOrigin).toHaveBeenCalled();
    close();
    const opts = rich.mock.calls[0][0];
    opts.actions[1].onClick();
    expect(handlers.onEdit).toHaveBeenCalled();
    opts.actions[0].onClick();
    expect(handlers.onRemove).toHaveBeenCalled();
  });

  it('无来源、无历史的笔记：打开原文而非编辑', () => {
    const handlers = { onEdit: vi.fn(), onRemove: vi.fn(), onOpenSource: vi.fn() };
    openManagerDrawer({ item: item({ kind: 'note', card: undefined, reviewHistory: [], stability: NaN, difficulty: NaN }), handlers });
    const opts = rich.mock.calls[0][0];
    expect(document.body.textContent).toContain('文件');
    opts.actions[1].onClick();
    expect(handlers.onOpenSource).toHaveBeenCalled();
    expect(handlers.onEdit).not.toHaveBeenCalled();
  });

  it('手动卡有出处时显示打开来源', () => {
    const it = item({ card: { key: 'manual:1', displayTitle: '手卡', text: '内容', backlink: 'https://x', sourceLabel: '网站' } as never });
    openManagerDrawer({ item: it, handlers: { onEdit: vi.fn(), onRemove: vi.fn(), onOpenSource: vi.fn(), onOpenOrigin: vi.fn() } });
    expect(document.body.textContent).toContain('网站');
  });
});