// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const wizard = vi.fn();
vi.mock('../src/review/card-wizard', () => ({ openCardWizard: (...a: unknown[]) => wizard(...a) }));
const ready = vi.fn(async () => true);
vi.mock('../src/review/ai-guide', () => ({ aiReadyOrGuide: (...a: unknown[]) => ready(...a) }));
const createAi = vi.fn();
vi.mock('../src/core/ai', () => ({ createAI: () => createAi() }));
const planApi = { addCards: vi.fn(), statusOf: vi.fn(), quota: vi.fn() };
vi.mock('../src/review/reader-api', () => ({ getReviewPlanApi: () => planApi }));
const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a) }));
const findApi = vi.fn();
const installState = vi.fn();
vi.mock('../src/review/reader-source', () => ({ findReaderReviewApi: (...a: unknown[]) => findApi(...a) }));
vi.mock('../src/core/reader-install', () => ({
  readReaderInstall: (...a: unknown[]) => installState(...a),
  isReaderHealthy: (s: { healthy?: boolean }) => s.healthy !== false,
}));

import { openSourcePicker } from '../src/review/source-pick-ui';

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20));
  await Promise.resolve();
};

function book(over: Record<string, unknown> = {}): any {
  return {
    id: 'b1', title: '生物', author: '作者', markCount: 2,
    marks: [
      { id: 'm1', text: '光能', chapterIndex: 0, chapterTitle: '第一章' },
      { id: 'm2', text: '化学能', chapterIndex: 0, chapterTitle: '第一章' },
    ],
    chapters: [
      { index: 0, title: '第一章', chars: 20 },
      { index: 1, title: '第二章', chars: 10 },
    ],
    ...over,
  };
}

function api(b: any = book()): any {
  return {
    reviewCatalog: vi.fn(async (id?: string) => (id ? { book: b } : { books: [b, { id: 'b2', title: '第二本', markCount: 0 }] })),
    reviewChapterText: vi.fn(async (_id: string, i: number) => (i === 1 ? '第二章正文' : '第一章正文')),
  };
}

function q<T extends Element = HTMLElement>(sel: string): T | null {
  return document.querySelector<T>(sel);
}

beforeEach(() => {
  document.body.innerHTML = '';
  wizard.mockReset();
  ready.mockReset().mockResolvedValue(true);
  createAi.mockReset();
  noticeFn.mockReset();
  findApi.mockReset();
  installState.mockReset();
});

describe('来源选择 · 书目与选章', () => {
  it('列出书目、打开一本书并勾选划线', async () => {
    const a = api();
    findApi.mockReturnValue(a);
    openSourcePicker({} as never);
    await flush();
    expect(document.body.textContent).toContain('生物');
    q<HTMLElement>('.bzrv-pick-book')?.click();
    await flush();
    expect(document.body.textContent).toContain('第一章');
    q<HTMLElement>('.bzrv-pick-link')?.click();
    expect((q<HTMLInputElement>('.bzrv-pick-check') as HTMLInputElement).checked).toBe(true);
    const fresh = q<HTMLInputElement>('.bzrv-pick-check')!;
    fresh.checked = false;
    fresh.dispatchEvent(new Event('change'));
    expect(q('.bzrv-pick-sum')?.textContent).toContain('0');
    q<HTMLElement>('.bzrv-pick-link')?.click();
  });

  it('未选内容先提示；选中后进入确认并可返回', async () => {
    findApi.mockReturnValue(api());
    openSourcePicker({} as never);
    await flush();
    q<HTMLElement>('.bzrv-pick-book')?.click();
    await flush();
    const cta = () => Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-btn')).find((b) => b.classList.contains('is-cta'))!;
    cta().click();
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    const cb = q<HTMLInputElement>('.bzrv-pick-check')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    cta().click();
    await flush();
    expect(document.body.textContent).toContain('确认');
    const back = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-btn')).find((b) => b.textContent?.includes('返回'));
    back?.click();
    expect(document.body.textContent).toContain('第一章');
  });

  it('按章节：切换、全选、字数统计与每章上限', async () => {
    findApi.mockReturnValue(api());
    openSourcePicker({} as never);
    await flush();
    q<HTMLElement>('.bzrv-pick-book')?.click();
    await flush();
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-tab'));
    tabs[1].click();
    expect(document.body.textContent).toContain('第一章');
    q<HTMLElement>('.bzrv-pick-link')?.click();
    expect(q('.bzrv-pick-sum')?.textContent).toContain('2');
    const cta = () => Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-btn')).find((b) => b.classList.contains('is-cta'))!;
    cta().click();
    await flush();
    expect(document.body.textContent).toContain('每章');
    const input = q<HTMLInputElement>('.bzrv-pick-limit-input')!;
    input.value = '3';
    input.dispatchEvent(new Event('input'));
    expect(document.body.textContent).toContain('确认');
  });

  it('书的划线为空时直接进章节页', async () => {
    findApi.mockReturnValue(api(book({ marks: [] })));
    openSourcePicker({} as never);
    await flush();
    q<HTMLElement>('.bzrv-pick-book')?.click();
    await flush();
    expect(q('.bzrv-pick-limit')).toBeNull();
    expect(document.body.textContent).toContain('第一章');
  });

  it('目录为空与书目为空都有空态', async () => {
    const a = api(book({ marks: [], chapters: [] }));
    findApi.mockReturnValue(a);
    openSourcePicker({} as never);
    await flush();
    q<HTMLElement>('.bzrv-pick-book')?.click();
    await flush();
    expect(document.body.textContent).toContain('目录');
    a.reviewCatalog.mockResolvedValue({ books: [] });
    openSourcePicker({} as never);
    await flush();
    expect(document.body.textContent).toContain('没有');
  });

  it('读目录失败与关闭按钮', async () => {
    const a = api();
    a.reviewCatalog.mockRejectedValue(new Error('bad'));
    findApi.mockReturnValue(a);
    openSourcePicker({} as never, { bookId: 'b1' });
    await flush();
    expect(document.body.textContent).toContain('读不出来');
    q<HTMLElement>('.bzrv-pick-x')?.click();
  });
});

describe('来源选择 · 开始制卡', () => {
  it('AI 未就绪时留在确认页', async () => {
    ready.mockResolvedValue(false);
    findApi.mockReturnValue(api());
    openSourcePicker({} as never);
    await flush();
    q<HTMLElement>('.bzrv-pick-book')?.click();
    await flush();
    const cb = q<HTMLInputElement>('.bzrv-pick-check')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-btn')).find((b) => b.classList.contains('is-cta'))!.click();
    await flush();
    Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-btn')).find((b) => b.classList.contains('is-cta'))!.click();
    await flush();
    expect(wizard).not.toHaveBeenCalled();
  });

  it('创建 AI 失败时提示', async () => {
    createAi.mockImplementation(() => { throw new Error('no'); });
    findApi.mockReturnValue(api());
    openSourcePicker({} as never);
    await flush();
    q<HTMLElement>('.bzrv-pick-book')?.click();
    await flush();
    const cb = q<HTMLInputElement>('.bzrv-pick-check')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    const cta = () => Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-btn')).find((b) => b.classList.contains('is-cta'))!;
    cta().click();
    await flush();
    cta().click();
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    expect(wizard).not.toHaveBeenCalled();
  });

  it('划线路径交给制卡窗口并执行 load', async () => {
    createAi.mockReturnValue({ chat: vi.fn(async () => '{"picked":[]}') });
    findApi.mockReturnValue(api());
    openSourcePicker({} as never, { bookId: 'b1' });
    await flush();
    const cb = q<HTMLInputElement>('.bzrv-pick-check')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    const cta = () => Array.from(document.querySelectorAll<HTMLElement>('.bzrv-pick-btn')).find((b) => b.classList.contains('is-cta'))!;
    cta().click();
    await flush();
    cta().click();
    await flush();
    expect(wizard).toHaveBeenCalled();
    const opts = wizard.mock.calls[0][2];
    const sources = await opts.load();
    expect(Array.isArray(sources)).toBe(true);
  });
});

describe('来源选择 · Reader 缺失引导', () => {
  it('未安装时提示并回退到宿主设置', async () => {
    findApi.mockReturnValue(null);
    installState.mockResolvedValue(null);
    const setting = { open: vi.fn(), openTabById: vi.fn() };
    openSourcePicker({ setting } as never);
    await flush();
    expect(noticeFn).toHaveBeenCalled();
  });

  it('已安装但未启用时提示未启用', async () => {
    findApi.mockReturnValue(null);
    installState.mockResolvedValue({ healthy: true, enabled: false });
    openSourcePicker({ setting: { open: vi.fn(), openTabById: vi.fn() } } as never);
    await flush();
    expect(noticeFn).toHaveBeenCalledWith(expect.any(String), 'info');
  });
});