// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a), notifyActionError: vi.fn() }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: any) => {
    const popup = document.createElement('div');
    const content = o.content as HTMLElement;
    popup.appendChild(content);
    document.body.appendChild(popup);
    const modal: any = { popup, close: vi.fn(() => { popup.remove(); o.onClose?.(); }), requestClose: o.requestClose };
    (content as any).__modal = modal;
    return modal;
  },
}));
const discard = vi.fn((cb: () => void) => cb());
vi.mock('../src/core/flow-dialog', () => ({ confirmDiscard: (cb: () => void) => discard(cb) }));
const api = { statusOf: vi.fn(async () => [] as Array<{ planned?: boolean }>), updateCard: vi.fn(async () => true) };
vi.mock('../src/review/reader-api', () => ({ getReviewPlanApi: () => api }));

import { openCreateCardPanel } from '../src/review/create-card-ui';
import type { ReviewCard } from '../src/review/data';

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20));
  await Promise.resolve();
};

const host = () => ({ deliver: vi.fn(), deliverEdit: vi.fn(), afterAdd: vi.fn(async () => undefined), focusAfterAdd: vi.fn(async () => undefined) });
const app = { loadLocalStorage: () => null, saveLocalStorage: vi.fn(), vault: { getAbstractFileByPath: () => null } } as never;

function btn(text: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>('.bzrv-create-actions button')).find((b) => b.textContent?.includes(text));
}
function primary(): HTMLElement {
  return document.querySelector<HTMLElement>('.bzrv-create-actions .bzrv-btn--primary')!;
}
function mode(i: number): HTMLElement {
  return document.querySelectorAll<HTMLElement>('.bzrv-create-mode')[i];
}

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  discard.mockClear();
  api.statusOf.mockReset().mockResolvedValue([]);
  api.updateCard.mockClear().mockResolvedValue(true);
});

describe('创建面板 · 文字卡', () => {
  it('输入文字后交给统一制卡流程', async () => {
    const h = host();
    openCreateCardPanel(app, h as never);
    const area = document.querySelector<HTMLTextAreaElement>('.bzrv-create-area')!;
    area.value = '光合作用把光能转成化学能。';
    area.dispatchEvent(new Event('input'));
    btn('下一步')?.click();
    await flush();
    expect(h.deliver).toHaveBeenCalled();
  });

  it('空文本提示；已在计划中提示', async () => {
    const h = host();
    openCreateCardPanel(app, h as never);
    btn('下一步')?.click();
    expect(noticeFn).toHaveBeenCalled();
    const area = document.querySelector<HTMLTextAreaElement>('.bzrv-create-area')!;
    area.value = '已有内容';
    api.statusOf.mockResolvedValue([{ planned: true }]);
    btn('下一步')?.click();
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it('编辑文字卡改正文与想法', () => {
    const h = host();
    const card = { key: 'manual:1', text: '旧文', comment: '旧想法' } as ReviewCard;
    openCreateCardPanel(app, h as never, card);
    const area = document.querySelector<HTMLTextAreaElement>('.bzrv-create-area')!;
    area.value = '新文';
    const input = document.querySelector<HTMLInputElement>('.bzrv-create-input')!;
    input.value = '新想法';
    primary().click();
    expect(h.deliverEdit).toHaveBeenCalledWith(card, '新文', '新想法');
  });
});

describe('创建面板 · 媒体与遮挡', () => {
  it('媒体卡缺媒体 / 缺背面提示', () => {
    const h = host();
    openCreateCardPanel(app, h as never);
    mode(1).click();
    btn('加入')?.click();
    expect(noticeFn).toHaveBeenCalled();
    const back = document.querySelector<HTMLTextAreaElement>('.bzrv-create-area--sm')!;
    back.value = '背面';
    back.dispatchEvent(new Event('input'));
    btn('加入')?.click();
    expect(noticeFn).toHaveBeenCalled();
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it('编辑媒体卡直接交付', async () => {
    const h = host();
    const card = { key: 'media:1', media: { images: ['a.png'], audio: '' }, frontHint: '正面', text: '背面' } as ReviewCard;
    openCreateCardPanel(app, h as never, card);
    primary().click();
    await flush();
    expect(api.updateCard).toHaveBeenCalled();
  });

  it('编辑遮挡卡直接交付', async () => {
    const h = host();
    const card = {
      key: 'occl:1', text: '图',
      occlusion: { image: 'a.png', regions: [{ x: 0, y: 0, w: 10, h: 10, label: '区域' }] },
    } as ReviewCard;
    openCreateCardPanel(app, h as never, card);
    primary().click();
    await flush();
    expect(api.updateCard).toHaveBeenCalled();
  });

  it('按来源更新可还原旧遮挡', () => {
    const h = host();
    const card = {
      key: 'occl:1', text: '图',
      occlusion: { image: 'a.png', regions: [{ x: 0, y: 0, w: 10, h: 10, label: '区域' }] },
    } as ReviewCard;
    openCreateCardPanel(app, h as never, card, { sourceUpdate: true });
    const restore = document.querySelector<HTMLElement>('[class*="restoreoccl"]') as HTMLElement;
    expect(restore.hidden).toBe(false);
    restore.click();
    expect(document.querySelectorAll('.bzrv-create-region').length).toBeGreaterThan(0);
  });

  it('切换卡型记住选择；未改动关闭直接关', () => {
    openCreateCardPanel(app, host() as never);
    mode(1).click();
    expect(app.saveLocalStorage).toHaveBeenCalled();
    expect(document.querySelectorAll('.bzrv-create-pane')[1].classList.contains('is-on')).toBe(true);
    mode(0).click();
    const cancel = document.querySelector<HTMLElement>('.bzrv-create-actions .bzrv-btn');
    cancel?.click();
    expect(document.querySelector('.bzrv-create')).toBeNull();
  });

  it('有草稿时关闭走二次确认', () => {
    discard.mockImplementation(() => undefined);
    openCreateCardPanel(app, host() as never);
    const area = document.querySelector<HTMLTextAreaElement>('.bzrv-create-area')!;
    area.value = '草稿';
    const modal = (document.querySelector('.bzrv-create') as any).__modal;
    modal.requestClose?.();
    expect(discard).toHaveBeenCalled();
  });
});