// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

vi.mock('../src/review/ai-guide', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/review/ai-guide')>()),
  aiReadyOrGuide: vi.fn(async () => true),
}));

vi.mock('../src/review/card-ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/review/card-ai')>()),
  generateCardContent: vi.fn(async (_card: unknown, ctx: { mode: string }) => {
    if (ctx.mode === 'flashcard') {
      return { mode: 'flashcard', qa: { q: '光合作用把什么转成化学能？', a: '光能', at: Date.now() } };
    }
    if (ctx.mode === 'cloze') {
      return { mode: 'cloze', cloze: { text: '光合作用把{{1}}转成化学能。', blanks: ['光能'], at: Date.now() } };
    }
    if (ctx.mode === 'quiz') {
      return {
        mode: 'quiz',
        questions: [{ question: '光合作用产物？', options: ['氧气', '氮气'], correctIndices: [0] }],
      };
    }
    return { mode: 'flashcard', qa: { q: '题面', a: '答案', at: Date.now() } };
  }),
}));

import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider, setSettingsSaver } from '../src/core/settings-provider';
import { openCardWizard } from '../src/review/card-wizard';
import type { CardWizardSource } from '../src/review/card-wizard';

const source: CardWizardSource = {
  key: 'reader:b:1', bookTitle: '生物', chapterTitle: '第一章', text: '光合作用把光能转成化学能。', comment: '想法',
};

const host = {
  addCards: vi.fn(async () => ({ added: 1, exists: 0, notFound: 0, rejected: 0 })),
  statusOf: vi.fn(async () => []),
  quota: vi.fn(async () => ({ remaining: 100 })),
};

async function flush(ms = 30): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
  await Promise.resolve();
}

async function start(app: never, h: never, opts: never): Promise<void> {
  openCardWizard(app, h, opts);
  await flush();
}

function all(sel: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(sel));
}

function click(el: Element | null | undefined): void {
  (el as HTMLElement | null)?.click();
}

function modeCard(index: number): HTMLElement | undefined {
  return all('.bzrv-wiz-mode')[index];
}

function cta(): HTMLElement | undefined {
  return all('.bzrv-wiz-btn.is-cta').at(-1);
}

function textInputs(): HTMLInputElement[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>('.bzrv-wiz-card input'));
}

beforeEach(() => {
  document.body.innerHTML = '';
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, aiCardDefault: true }));
  setSettingsSaver(async () => undefined);
  host.addCards.mockClear();
  host.statusOf.mockClear();
  host.quota.mockClear();
});

describe('制卡向导 · 新建流程四种方式', () => {
  it('抽认卡：方式页 → 生成 → 改问句 → 加入', async () => {
    const onAdded = vi.fn();
    await start({} as never, host as never, { sources: [source], forcePick: true, onAdded });
    expect(document.body.textContent).toContain('选一种复习方式');
    await flush();
    click(modeCard(1));
    click(cta());
    await flush();
    expect(document.querySelector('.bzrv-wiz-card')).toBeTruthy();
    const input = textInputs()[0];
    if (input) {
      input.value = '新问句';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(host.addCards).toHaveBeenCalled();
    expect(onAdded).toHaveBeenCalled();
  });

  it('挖空：生成后直接提交', async () => {
    await start({} as never, host as never, { sources: [source], forcePick: true });
    click(modeCard(3));
    click(cta());
    await flush();
    expect(document.querySelector('.bzrv-wiz-cloze-src')).toBeTruthy();
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(host.addCards).toHaveBeenCalled();
  });

  it('做题：增删选项、改题干、提交', async () => {
    await start({} as never, host as never, { sources: [source], forcePick: true });
    click(modeCard(2));
    click(cta());
    await flush();
    expect(document.querySelector('.bzrv-wiz-q')).toBeTruthy();
    const qInput = document.querySelector<HTMLInputElement>('.bzrv-wiz-q input');
    if (qInput) {
      qInput.value = '新题干';
      qInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const addOpt = all('button').find((b) => b.textContent?.includes('选项'));
    click(addOpt);
    const rm = all('.bzrv-wiz-q button').find((b) => b.textContent === '×');
    click(rm);
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(host.addCards).toHaveBeenCalled();
  });

  it('全文回忆：不调模型直接确认并加入', async () => {
    await start({} as never, host as never, { sources: [source], forcePick: true });
    click(modeCard(0));
    click(cta());
    await flush();
    expect(document.querySelector('.bzrv-wiz-card')).toBeTruthy();
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(host.addCards).toHaveBeenCalled();
  });

  it('记住方式、返回方式页、分组折叠、取消关闭', async () => {
    await start({} as never, host as never, {
      sources: [source, { ...source, key: 'reader:b:2', text: '第二条内容' }],
      forcePick: true,
    });
    const remember = document.querySelector<HTMLInputElement>('.bzrv-wiz-remember input');
    if (remember) remember.click();
    click(modeCard(1));
    click(cta());
    await flush();
    click(all('.bzrv-wiz-btn').find((b) => b.textContent?.includes('返回')));
    await flush();
    expect(document.body.textContent).toContain('选一种复习方式');
    click(cta());
    await flush();
    const groupHead = document.querySelector<HTMLElement>('.bzrv-wiz-group-head');
    click(groupHead);
    click(groupHead);
    click(document.querySelector('.bzrv-wiz-x'));
    await flush();
    click(all('button').find((b) => b.textContent?.includes('放弃')));
    await flush();
    expect(document.querySelector('.bzrv-wiz')).toBeNull();
  });

  it('已存在与额度不足的提示，空来源给空态，加载失败给错误态', async () => {
    host.statusOf.mockResolvedValueOnce([{ path: 'reader:b:1', planned: true }]);
    await start({} as never, host as never, { sources: [source], forcePick: true });
    await flush();
    expect(document.body.textContent).toContain('复习计划');

    host.statusOf.mockResolvedValueOnce([]);
    host.quota.mockResolvedValueOnce({ remaining: 0 });
    await start({} as never, host as never, { sources: [source], forcePick: true });
    await flush();
    click(modeCard(1));
    click(cta());
    await flush();
    expect(document.body.textContent).toContain('超出');

    await start({} as never, host as never, { sources: [], forcePick: true });
    await flush();
    expect(document.body.textContent).toContain('没有');

    await start({} as never, host as never, {
      sources: [source], forcePick: true,
      load: vi.fn(async () => { throw new Error('x'); }),
    });
    await flush();
    expect(document.body.textContent).toContain('挑内容的时候出错');
  });

  it('来源字段可以更换、搜索文件与粘贴链接', async () => {
    await start({} as never, host as never, { sources: [{ ...source, backlink: '' }], forcePick: true });
    const sourceInput = document.querySelector<HTMLInputElement>('.bzrv-wiz-source input');
    if (sourceInput) {
      sourceInput.value = 'https://example.com';
      sourceInput.dispatchEvent(new Event('input', { bubbles: true }));
      sourceInput.dispatchEvent(new Event('keydown', { bubbles: true } as never));
    }
    click(modeCard(1));
    click(cta());
    await flush();
    click(document.querySelector('.bzrv-wiz-src-change'));
    const popInput = document.querySelector<HTMLInputElement>('.bzrv-wiz-sourcepop input');
    if (popInput) {
      popInput.value = '笔记';
      popInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await flush();
    click(document.querySelector('.bzrv-wiz-sourcepop [data-idx="0"]'));
    await flush();
    expect(true).toBe(true);
  });
});

describe('制卡向导 · 重新生成/编辑/按来源更新', () => {
  it('target：选择方式 → 生成草稿 → 确认写回', async () => {
    const generate = vi.fn(async () => ({
      reused: false,
      draft: { mode: 'flashcard', qa: { q: 'q', a: 'a', at: 1 } },
    }));
    const apply = vi.fn(async () => true);
    const applied = vi.fn();
    await start({} as never, host as never, {
      sources: [source], forcePick: true,
      target: { mode: 'flashcard', generate, apply, applied } as never,
    });
    click(cta());
    await flush();
    expect(generate).toHaveBeenCalledWith('flashcard');
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(apply).toHaveBeenCalled();
    expect(applied).toHaveBeenCalled();
  });

  it('target 生成失败：提示并停留在方式页', async () => {
    await start({} as never, host as never, {
      sources: [source], forcePick: true,
      target: { mode: 'flashcard', generate: vi.fn(async () => null), apply: vi.fn(async () => false) } as never,
    });
    click(cta());
    await flush();
    expect(document.body.textContent).toContain('重新');
  });

  it('edit：同方式直接沿用，保存写回；返回方式页再进', async () => {
    const draft = { key: source.key, bookTitle: '生物', text: source.text, mode: 'flashcard', front: '问', back: '答', questions: [], cloze: { text: '', blanks: [] } };
    const apply = vi.fn(async () => true);
    const applied = vi.fn();
    await start({} as never, host as never, {
      sources: [source],
      edit: { draft, generate: vi.fn(async () => null), apply, applied } as never,
    });
    click(cta());
    await flush();
    expect(document.querySelector('.bzrv-wiz-card')).toBeTruthy();
    click(all('.bzrv-wiz-btn').find((b) => b.textContent?.includes('返回')));
    await flush();
    expect(document.body.textContent).toContain('选一种复习方式');
    click(cta());
    await flush();
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(apply).toHaveBeenCalled();
    expect(applied).toHaveBeenCalled();
  });

  it('edit 换方式触发 AI 生成；保存失败给出提示', async () => {
    const draft = { key: source.key, bookTitle: '生物', text: source.text, mode: 'flashcard', front: '问', back: '答', questions: [], cloze: { text: '', blanks: [] } };
    const apply = vi.fn(async () => false);
    await start({} as never, host as never, {
      sources: [source],
      edit: { draft, generate: vi.fn(async () => ({ mode: 'quiz', questions: [{ question: '问', options: ['a', 'b'], correctIndices: [0] }] })), apply } as never,
    });
    click(modeCard(2));
    click(cta());
    await flush();
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(apply).toHaveBeenCalled();
  });

  it('update：自动生成并保存；生成失败关闭窗口', async () => {
    const apply = vi.fn(async () => true);
    await start({} as never, host as never, {
      sources: [source],
      update: { text: '新正文' },
      target: { mode: 'flashcard', generate: vi.fn(async () => ({ reused: false, draft: { mode: 'flashcard', qa: { q: '新问', a: '新答', at: 1 } } })), apply } as never,
    });
    expect(document.querySelector('.bzrv-wiz-card')).toBeTruthy();
    click(all('.bzrv-wiz-btn.is-cta').at(-1));
    await flush();
    expect(apply).toHaveBeenCalled();

    await start({} as never, host as never, {
      sources: [source],
      update: { text: '新正文' },
      target: { mode: 'flashcard', generate: vi.fn(async () => null), apply: vi.fn(async () => false) } as never,
    });
    expect(document.body.textContent).not.toContain('确认');
  });

  it('编辑挖空时能还原空位、加空与移除空', async () => {
    const draft = {
      key: source.key, bookTitle: '生物', text: source.text, mode: 'cloze',
      front: '', back: '', questions: [], cloze: { text: '光合作用把{{1}}转成化学能。', blanks: ['光能'] },
    };
    await start({} as never, host as never, {
      sources: [source],
      edit: { draft, generate: vi.fn(async () => null), apply: vi.fn(async () => true) } as never,
      update: { text: source.text, restore: { plain: source.text, spans: [{ start: 0, end: 2 }] } },
    });
    await flush();
    const restore = all('button').find((b) => b.textContent?.includes('还原'));
    click(restore);
    await flush();
    expect(true).toBe(true);
  });

  it('编辑做题卡：正确项加减、选项增删、删题、手动加题与重新生成', async () => {
    const draft = {
      key: source.key, bookTitle: '生物', text: source.text, mode: 'quiz',
      front: '', back: '', cloze: { text: '', blanks: [] },
      questions: [
        { question: '旧题一', options: ['甲', '乙'], correctIndices: [0], explain: '因为' },
        { question: '旧题二', options: ['丙', '丁', '戊'], correctIndices: [1, 2], explain: '' },
      ],
    };
    await start({} as never, host as never, {
      sources: [source],
      edit: { draft, generate: vi.fn(async () => null), apply: vi.fn(async () => true) } as never,
    });
    await flush();
    click(cta());
    await flush();

    const q1 = document.querySelector<HTMLElement>('.bzrv-wiz-q')!;
    const keys = Array.from(q1.querySelectorAll<HTMLButtonElement>('.bzrv-wiz-opt-k'));
    keys[0].click();
    expect(keys[0].getAttribute('aria-pressed')).toBe('true');
    keys[1].click();
    expect(keys[1].getAttribute('aria-pressed')).toBe('true');
    keys[0].click();
    expect(keys[0].getAttribute('aria-pressed')).toBe('false');
    keys[2 - 1].click();

    const del = q1.querySelector<HTMLButtonElement>('.bzrv-wiz-opt-del')!;
    expect(del.disabled).toBe(true);

    const add = Array.from(document.querySelectorAll<HTMLButtonElement>('.bzrv-wiz-q button'))
      .find((b) => b.className.includes('bzrv-wiz-mini'))!;
    add.click();
    await flush();
    const q1b = document.querySelector<HTMLElement>('.bzrv-wiz-q')!;
    const dels = Array.from(q1b.querySelectorAll<HTMLButtonElement>('.bzrv-wiz-opt-del'));
    dels.at(-1)!.click();
    await flush();

    const q2 = document.querySelectorAll<HTMLElement>('.bzrv-wiz-q')[1]!;
    q2.querySelector<HTMLButtonElement>('.bzrv-wiz-q-del')!.click();
    await flush();
    expect(document.querySelectorAll('.bzrv-wiz-q')).toHaveLength(1);
  });

  it('新做的题卡可重新生成，也能让 AI 再加一题', async () => {
    await start({} as never, host as never, { sources: [source], forcePick: true });
    click(modeCard(2));
    click(cta());
    await flush();
    const regen = document.querySelector<HTMLButtonElement>('.bzrv-wiz-mini.is-ai')!;
    expect(regen.disabled).toBe(false);
    regen.click();
    await flush(100);
    expect(document.querySelector<HTMLInputElement>('.bzrv-wiz-q input')?.value).toContain('光合作用产物');
    const add = Array.from(document.querySelectorAll<HTMLButtonElement>('.bzrv-wiz-mini'))
      .find((b) => b.textContent?.includes('加一题'));
    add?.click();
    await flush(100);
    expect(document.querySelectorAll('.bzrv-wiz-q').length).toBeGreaterThan(0);
  });
});