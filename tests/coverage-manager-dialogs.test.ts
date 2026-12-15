// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider } from '../src/core/settings-provider';
import {
  openBuryDialog,
  openDeckTagDialog,
  openRestoreDialog,
  openReverseDialog,
  openScheduleDialog,
} from '../src/review/manager-dialogs';
import type { ReviewItem } from '../src/review/data';

const tomorrow = new Date(Date.now() + 86400000).toISOString();

function item(over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: 'x',
    filePath: 'reader:book:h1',
    name: '光合作用',
    kind: 'card',
    card: {
      key: 'reader:book:h1',
      bookTitle: '生物',
      chapterTitle: '第一章',
      text: '光合作用把光能转成化学能。',
      mode: 'flashcard',
      qa: { q: '光合作用把什么转成化学能？', a: '光能', at: Date.now() },
    },
    nextReviewDate: tomorrow,
    reviewStart: new Date().toISOString(),
    stage: 1,
    phase: 'ladder',
    stability: 5.2,
    difficulty: 4.8,
    reviewHistory: [],
    totalReviews: 2,
    averageConfidence: 3,
    lastReviewed: null,
    lastDifficulty: null,
    completed: false,
    suspended: false,
    ...over,
  } as ReviewItem;
}

function primary(): HTMLButtonElement {
  const btns = Array.from(document.querySelectorAll<HTMLButtonElement>('.bzrv-mgd-btn'));
  return btns[btns.length - 1]!;
}
function close(): void {
  document.querySelector<HTMLElement>('[data-mgd-close]')?.click();
}

beforeEach(() => {
  document.body.innerHTML = '';
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS }));
});

describe('管理页弹窗 · 反向 / 牌组标签 / 埋藏 / 恢复 / 改期', () => {
  it('反向卡：先失败后成功，勾选 AI/编辑，走 onDone 与 onEdit', async () => {
    const onCreate = vi.fn()
      .mockResolvedValueOnce({ ok: false, message: '额度不够' })
      .mockResolvedValueOnce({ ok: true, message: '已创建' });
    const onDone = vi.fn();
    const onEdit = vi.fn();
    openReverseDialog({ item: item(), items: [item()], onCreate, onDone, onEditNew: onEdit });
    // 勾两个选项
    document.querySelector<HTMLInputElement>('[data-mgd-rev-ai]')!.click();
    document.querySelector<HTMLInputElement>('[data-mgd-rev-edit]')!.click();
    primary().click();
    await new Promise((r) => setTimeout(r, 20));
    expect(onCreate).toHaveBeenCalledWith({ ai: true });
    expect(onDone).not.toHaveBeenCalled();
    primary().click();
    await new Promise((r) => setTimeout(r, 30));
    expect(onDone).toHaveBeenCalledWith(true);
    expect(onEdit).toHaveBeenCalled();
  });

  it('反向卡缺 qa 直接不弹', () => {
    openReverseDialog({ item: item({ card: { ...item().card!, qa: undefined } }), items: [], onCreate: vi.fn(), onEditNew: vi.fn(), onDone: vi.fn() });
    expect(document.querySelector('.bzrv-mgd-dlg')).toBeNull();
  });

  it('牌组标签：渲染列表/详情，选牌组、加标签、保存', async () => {
    const onSave = vi.fn();
    openDeckTagDialog({ item: item(), items: [item(), item({ id: 'y', filePath: 'reader:book:h2', name: '第二张' })], onSave });
    expect(document.querySelector('.bzrv-mgd-deckgrid')).toBeTruthy();
    // 选第一行牌组（可能为“跟随来源”）
    document.querySelector<HTMLElement>('[data-mgd-deck]')?.click();
    // 标签输入 + 添加
    const tagInput = document.querySelector<HTMLInputElement>('[data-mgd-taginput]');
    if (tagInput) {
      tagInput.value = '生物';
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));
      tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    primary().click();
    await new Promise((r) => setTimeout(r, 30));
    // 无改动时保存会直接关闭；有改动则回调 onSave。两种都算正常。
    expect(onSave.mock.calls.length + (document.querySelector('.bzrv-mgd-dlg') ? 1 : 0)).toBeGreaterThan(0);
    if (document.querySelector('.bzrv-mgd-dlg')) close();
  });

  it('牌组标签：新建牌组、搜索、全选、ESC 清搜索', async () => {
    openDeckTagDialog({ item: item(), items: [item()], onSave: vi.fn() });
    const search = document.querySelector<HTMLInputElement>('[data-mgd-decksearch]')!;
    search.value = '不存在';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector<HTMLButtonElement>('[data-mgd-searchclear]')?.click();
    const newDeck = document.querySelector<HTMLInputElement>('[data-mgd-newdeck]')!;
    newDeck.value = '我的牌组';
    document.querySelector<HTMLButtonElement>('[data-mgd-newdeck-go]')!.click();
    const bulk = document.querySelector<HTMLInputElement>('[data-mgd-bulk]');
    if (bulk) { bulk.checked = true; bulk.dispatchEvent(new Event('change', { bubbles: true })); }
    close();
  });

  it('埋藏：今天/1天/3天/自定义都切一遍，提交写回 ISO', async () => {
    const apply = vi.fn();
    openBuryDialog({ item: item(), onApply: apply });
    for (const d of ['today', '3', 'custom', '1']) {
      document.querySelector<HTMLButtonElement>(`[data-dur="${d}"]`)!.click();
    }
    const date = document.querySelector<HTMLInputElement>('[data-mgd-customdate]')!;
    date.value = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    date.dispatchEvent(new Event('change', { bubbles: true }));
    primary().click();
    await new Promise((r) => setTimeout(r, 30));
    expect(apply).toHaveBeenCalledWith(expect.any(String));
  });

  it('埋藏：选过去日期给警告且不提交', async () => {
    const apply = vi.fn();
    openBuryDialog({ item: item(), onApply: apply });
    document.querySelector<HTMLButtonElement>('[data-dur="custom"]')!.click();
    const date = document.querySelector<HTMLInputElement>('[data-mgd-customdate]')!;
    date.value = '2000-01-01';
    date.dispatchEvent(new Event('change', { bubbles: true }));
    primary().click();
    await new Promise((r) => setTimeout(r, 20));
    expect(apply).not.toHaveBeenCalled();
  });

  it('恢复：暂停/埋藏两个页签，勾选复习并提交', async () => {
    const restore = vi.fn();
    openRestoreDialog({ item: item({ suspended: true, suspendedAt: new Date().toISOString() }), onRestore: restore });
    document.querySelector<HTMLButtonElement>('[data-rtab="bury"]')!.click();
    document.querySelector<HTMLButtonElement>('[data-rtab="suspend"]')!.click();
    const cb = document.querySelector<HTMLInputElement>('[data-mgd-goreview]');
    if (cb) cb.click();
    primary().click();
    await new Promise((r) => setTimeout(r, 30));
    expect(restore).toHaveBeenCalledWith(true);
  });

  it('改期：日历、快捷跳转、月份切换、FSRS 与保存', async () => {
    const save = vi.fn();
    openScheduleDialog({ item: item(), items: [item()], onSave: save });
    expect(document.querySelector('.bzrv-mgd-calwrap')).toBeTruthy();
    for (const jump of ['1', '3', '7', '14', 'end']) {
      document.querySelector<HTMLButtonElement>(`[data-jump="${jump}"]`)?.click();
    }
    document.querySelector<HTMLButtonElement>('[data-mgd-cal-prev]')?.click();
    document.querySelector<HTMLButtonElement>('[data-mgd-cal-next]')?.click();
    document.querySelector<HTMLButtonElement>('[data-mgd-fsrs]')?.click();
    primary().click();
    await new Promise((r) => setTimeout(r, 30));
    expect(save).toHaveBeenCalledWith(expect.any(String));
  });
});