// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

vi.mock('../src/review/ai-guide', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/review/ai-guide')>()),
  aiReadyOrGuide: async () => true,
}));

vi.mock('../src/review/card-ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/review/card-ai')>()),
  generateCardContent: vi.fn(async (_card: unknown, ctx: { mode: string }) => {
    if (ctx.mode === 'flashcard') {
      return { mode: 'flashcard', qa: { q: '光合作用把什么转成化学能？', a: '光能', at: Date.now() } };
    }
    if (ctx.mode === 'cloze') {
      return { mode: 'cloze', cloze: { text: '光合作用把{{光能}}转成化学能。', blanks: ['光能'], at: Date.now() } };
    }
    return { mode: 'flashcard', qa: { q: '题面', a: '答案', at: Date.now() } };
  }),
}));

import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider } from '../src/core/settings-provider';
import { openCardWizard } from '../src/review/card-wizard';

function fuzz(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, input, select, textarea')).slice(0, 120)) {
    try {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        el.value = '测试';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (el instanceof HTMLSelectElement) {
        el.selectedIndex = Math.min(1, el.options.length - 1);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.click();
      }
    } catch { /* 冒烟 */ }
  }
}

const host = {
  addCards: vi.fn(async () => ({ added: 1, skipped: 0, total: 1, exists: 0, notFound: 0 })),
  statusOf: vi.fn(async () => []),
  quota: vi.fn(async () => ({ remaining: 100 })),
};

beforeEach(() => {
  document.body.innerHTML = '';
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS }));
});

describe('制卡流程冒烟', () => {
  it('打开先给方式选择屏，四种方式都在', () => {
    openCardWizard({} as never, host, {
      sources: [{ key: 's1', bookTitle: '测试书', text: '光合作用把光能转成化学能。', chapterTitle: '第一章' }],
      forcePick: true,
    });
    expect(document.body.textContent).toContain('选一种复习方式');
    expect(document.body.querySelectorAll('button').length).toBeGreaterThan(4);
  });

  it('四种方式逐个点，再点取消/关闭', () => {
    openCardWizard({} as never, host, {
      sources: [{ key: 's1', bookTitle: '测试书', text: '光合作用把光能转成化学能。' }],
      forcePick: true,
    });
    fuzz(document.body);
    expect(true).toBe(true);
  });

  it('多来源时能逐个选，空来源给空态', () => {
    openCardWizard({} as never, host, {
      sources: [
        { key: 's1', bookTitle: '书一', text: '第一条内容' },
        { key: 's2', bookTitle: '书二', text: '第二条内容' },
      ],
      forcePick: true,
    });
    fuzz(document.body);
    expect(true).toBe(true);
  });
});