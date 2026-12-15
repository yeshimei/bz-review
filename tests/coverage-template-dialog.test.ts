// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a) }));
const rich = vi.hoisted(() => ({ opts: null as any }));
vi.mock('../src/review/manager-dialog-shell', () => ({
  openRichDialog: (o: any) => {
    rich.opts = o;
    const body = document.createElement('div');
    body.innerHTML = o.bodyHtml;
    document.body.appendChild(body);
    return {
      body,
      close: vi.fn(() => body.remove()),
      setHint: vi.fn(),
    };
  },
}));

import { openTemplateEditor } from '../src/review/template-dialog';
import type { ReviewCard } from '../src/review/data';

const card = {
  key: 'k', mode: 'flashcard', displayTitle: '标题',
  qa: { q: '问题', a: '答案', at: 1 }, text: '正文', comment: '想法',
  bookTitle: '生物', chapterTitle: '第一章',
} as ReviewCard;

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
});

describe('卡片模板编辑', () => {
  it('打开即按当前模板勾选并渲染预览', () => {
    openTemplateEditor({} as never, card, vi.fn());
    expect(rich.opts.title).toBeTruthy();
    expect(document.body.textContent).toContain('问题');
    expect(document.querySelectorAll('input[data-side]').length).toBeGreaterThan(3);
    expect(document.querySelector('[data-mgd-tcard]')?.textContent).toContain('问题');
  });

  it('切换预设、勾选与前后预览页', () => {
    openTemplateEditor({} as never, card, vi.fn());
    document.querySelector<HTMLElement>('[data-preset="source"]')?.click();
    document.querySelector<HTMLElement>('[data-tplpane="back"]')?.click();
    expect(document.body.textContent).toContain('生物');
    const box = document.querySelector<HTMLInputElement>('input[data-side="back"][data-field="book"]')!;
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(document.querySelector('[data-mgd-tcard]')?.textContent).not.toContain('生物');
    document.querySelector<HTMLElement>('[data-tplpane="back"]')?.click();
    expect(document.querySelector('[data-tplpane="back"]')?.classList.contains('is-on')).toBe(true);
    document.querySelector<HTMLElement>('[data-tplpane="front"]')?.click();
  });

  it('两面都空时阻止保存并提示', async () => {
    openTemplateEditor({} as never, card, vi.fn());
    const doc = document;
    doc.querySelectorAll<HTMLInputElement>('input[data-side]').forEach((b) => { b.checked = false; b.dispatchEvent(new Event('change')); });
    const save = rich.opts.actions.find((a: any) => a.kind === 'primary');
    await save.onClick();
    expect(noticeFn).toHaveBeenCalled();
  });

  it('保存有效模板、重置与取消', async () => {
    const onSave = vi.fn(async () => undefined);
    openTemplateEditor({} as never, card, onSave);
    const reset = rich.opts.actions[0];
    reset.onClick();
    expect(document.querySelector('[data-mgd-tcard]')?.textContent).toBeTruthy();
    const save = rich.opts.actions.find((a: any) => a.kind === 'primary');
    await save.onClick();
    expect(onSave).toHaveBeenCalled();
  });
});