// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { setSettingsProvider } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';
import { CardSession, speakLabelOf, speakTextOf, sourceOf } from '../src/review/card-session';
import type { ReviewItem } from '../src/review/data';

function item(over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: 'x', kind: 'card', filePath: 'reader:b:1', name: '示例', reviewStart: new Date().toISOString(),
    stage: 2, phase: 'fsrs', stability: 3, difficulty: 0.3, reviewHistory: [], totalReviews: 1,
    averageConfidence: 0.5, nextReviewDate: new Date().toISOString(), lastReviewed: null,
    lastDifficulty: null, completed: false,
    card: { key: 'reader:b:1', bookTitle: '书', text: '光合作用把光能转成化学能。', qa: { q: '光合作用把什么转成化学能？', a: '光能', at: 1 } },
    ...over,
  } as ReviewItem;
}

function host(): HTMLElement {
  const h = document.createElement('div');
  document.body.appendChild(h);
  return h;
}

function click(sel: string): void {
  document.querySelector<HTMLElement>(sel)?.click();
}

async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 10));
  await Promise.resolve();
}

beforeEach(() => {
  document.body.innerHTML = '';
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, reviewRatingKeys: '1234', reviewSpeak: true }));
});

describe('卡片会话 · 辅助纯函数', () => {
  it('speakLabel / speakText / source 边界', () => {
    expect(speakLabelOf('idle')).toBeTruthy();
    expect(speakLabelOf('loading')).toBeTruthy();
    expect(speakLabelOf('playing')).toBeTruthy();
    expect(speakTextOf(item(), 'prompt').text).toBeTypeOf('string');
    expect(sourceOf(item())).toContain('书');
    const note = item({ card: { key: 'n', bookTitle: '笔记', text: '正文' } as never, filePath: 'notes/a.md' });
    expect(sourceOf(note)).toContain('笔记');
  });
});

describe('卡片会话 · 全文与抽认卡', () => {
  it('全文卡直接评级并退出', async () => {
    const onRate = vi.fn(async () => undefined);
    const onExit = vi.fn();
    const s = new CardSession({ app: {} as never, host: host(), queue: [item({ card: { key: 'p1', bookTitle: '生物', text: '光合作用把光能转成化学能。' } as never, filePath: 'reader:b:1' })], mode: 'plain', onRate, onExit });
    s.start();
    expect(document.body.textContent).toContain('光合作用');
    click('[data-r="good"]');
    await flush();
    expect(onRate).toHaveBeenCalledWith(expect.anything(), 'good');
    expect(onExit).toHaveBeenCalledWith(true);
    s.destroy();
  });

  it('抽认卡：空格揭示后评级，支持队列跳转与退出', async () => {
    const onRate = vi.fn(async () => undefined);
    const onExit = vi.fn();
    const q = [item(), item({ id: 'y', filePath: 'reader:b:2', name: '二' })];
    const s = new CardSession({ app: {} as never, host: host(), queue: q, mode: 'flashcard', onRate, onExit });
    s.start();
    expect(document.querySelector('[data-act="reveal"]')).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await flush();
    expect(document.body.textContent).toContain('光能');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    await flush();
    expect(onRate).toHaveBeenCalled();
    // 跳到最后一条再退出
    click('[data-jump-index="1"]');
    await flush();
    click('[data-act="exit"]');
    await flush();
    expect(onExit).toHaveBeenCalled();
    s.destroy();
  });

  it('来源按钮与键盘忽略路径', async () => {
    const onOrigin = vi.fn();
    const s = new CardSession({ app: {} as never, host: host(), queue: [item()], mode: 'flashcard', onRate: async () => undefined, onExit: vi.fn(), onOrigin });
    s.start();
    click('[data-act="reveal"]');
    await flush();
    click('[data-act="origin"]');
    expect(onOrigin).toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    s.destroy();
  });
});

describe('卡片会话 · 挖空/做题/上下文', () => {
  it('挖空：填空、检查、评级', async () => {
    const it = item({ card: { key: 'k', bookTitle: '书', text: '光合作用把光能转成化学能。', mode: 'cloze', cloze: { text: '光合作用把{{1}}转成化学能。', blanks: ['光能'], at: 1 } } as never });
    const onRate = vi.fn(async () => undefined);
    const s = new CardSession({ app: {} as never, host: host(), queue: [it], mode: 'cloze', onRate, onExit: vi.fn() });
    s.start();
    const input = document.querySelector<HTMLInputElement>('input.bzrv-cs-slot')!;
    input.value = '光能';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    click('[data-act="check"]');
    await flush();
    expect(document.body.textContent).toContain('光能');
    click('[data-r="easy"]');
    await flush();
    expect(onRate).toHaveBeenCalled();
    s.destroy();
  });

  it('挖空遮掩：逐个揭开与全部揭开', async () => {
    const it = item({ card: { key: 'k', bookTitle: '书', text: '光合作用把光能转成化学能。', mode: 'cloze', cloze: { text: '光合作用把{{1}}转成化学能。', blanks: ['光能'], at: 1 } } as never });
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, reviewRatingKeys: '1234', reviewClozeStyle: 'veil' }));
    const s = new CardSession({ app: {} as never, host: host(), queue: [it], mode: 'cloze', onRate: async () => undefined, onExit: vi.fn() });
    s.start();
    click('[data-veil="0"]');
    await flush();
    click('[data-act="veil-all"]');
    await flush();
    click('[data-r="good"]');
    s.destroy();
  });

  it('做题：单选、下一题、交卷、评级', async () => {
    const questions = [
      { question: '产物？', options: ['氧气', '氮气'], correctIndices: [0] },
      { question: '场所？', options: ['叶绿体', '线粒体'], correctIndices: [0] },
    ];
    const it = item({ card: { key: 'k', bookTitle: '书', text: '正文', mode: 'quiz' } as never });
    const onRate = vi.fn(async () => undefined);
    const s = new CardSession({
      app: {} as never, host: host(), queue: [it], mode: 'quiz', onRate, onExit: vi.fn(),
      loadQuiz: async () => questions,
    });
    s.start();
    await flush();
    click('.bzrv-cs-opt');
    click('[data-act="next"]');
    await flush();
    click('.bzrv-cs-opt');
    click('[data-act="next"]');
    await flush();
    click('[data-act="finish"]');
    await flush();
    click('[data-r="good"]');
    await flush();
    expect(onRate).toHaveBeenCalled();
    s.destroy();
  });

  it('做题多选：待选提交', async () => {
    const questions = [{ question: '多选', options: ['a', 'b', 'c'], correctIndices: [0, 1] }];
    const s = new CardSession({
      app: {} as never, host: host(), queue: [item()], mode: 'quiz', onRate: async () => undefined, onExit: vi.fn(),
      loadQuiz: async () => questions,
    });
    s.start();
    await flush();
    const opts = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-cs-opt'));
    opts[0].click();
    opts[1].click();
    click('[data-act="quiz-submit"]');
    await flush();
    click('[data-act="next"]');
    await flush();
    click('[data-act="finish"]');
    s.destroy();
  });

  it('做题无题库时降级看原文', async () => {
    const s = new CardSession({
      app: {} as never, host: host(), queue: [item({ card: { key: 'k', bookTitle: '书', text: '正文', mode: 'quiz' } as never })],
      mode: 'quiz', onRate: async () => undefined, onExit: vi.fn(), loadQuiz: async () => null,
    });
    s.start();
    await flush();
    expect(document.body.textContent).toContain('正文');
    s.destroy();
  });

  it('上下文：揭示后评级', async () => {
    const it = item({ card: { key: 'k', bookTitle: '书', text: '光合作用把光能转成化学能。', mode: 'context' } as never });
    const onRate = vi.fn(async () => undefined);
    const s = new CardSession({ app: {} as never, host: host(), queue: [it], mode: 'context', onRate, onExit: vi.fn() });
    s.start();
    click('[data-act="reveal"]');
    await flush();
    click('[data-r="hard"]');
    await flush();
    expect(onRate).toHaveBeenCalled();
    s.destroy();
  });

  it('遮挡：点开所有区域后才可评级', async () => {
    const it = item({
      card: {
        key: 'k', bookTitle: '书', text: '图', mode: 'occlusion',
        occlusion: { image: 'x.png', regions: [{ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 10, w: 10, h: 10 }] },
        media: { images: ['x.png'] },
      } as never,
    });
    const app = { vault: { adapter: { getResourcePath: () => 'app://x.png' } } };
    const s = new CardSession({ app: app as never, host: host(), queue: [it], mode: 'occlusion', onRate: async () => undefined, onExit: vi.fn() });
    s.start();
    const regions = Array.from(document.querySelectorAll<HTMLElement>('[data-region]'));
    for (const r of regions) r.click();
    await flush();
    click('[data-r="good"]');
    s.destroy();
  });
});

describe('卡片会话 · 选项打乱（2026-12-24）', () => {
  it('开：选项顺序打乱，点重映射后的正确项判对', async () => {
    const rand = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, reviewRatingKeys: '1234', reviewSpeak: true, shuffleQuestions: false, shuffleOptions: true }));
      const questions = [{ question: '产物？', options: ['氧气', '氮气'], correctIndices: [0] }];
      const it = item({ card: { key: 'k', bookTitle: '书', text: '正文', mode: 'quiz' } as never });
      const s = new CardSession({
        app: {} as never, host: host(), queue: [it], mode: 'quiz', onRate: vi.fn(async () => undefined), onExit: vi.fn(),
        loadQuiz: async () => questions,
      });
      s.start();
      await flush();
      const texts = () => Array.from(document.querySelectorAll('.bzrv-cs-opt .bzrv-cs-opt-t')).map((el) => el.textContent);
      expect(texts()).toEqual(['氮气', '氧气']);
      // 正确答案「氧气」被挪到第 2 位（index 1）
      const opts = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-cs-opt'));
      opts[1].click();
      await flush();
      const after = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-cs-opt'));
      expect(after[1].classList.contains('correct')).toBe(true);
      expect(after[0].classList.contains('wrong')).toBe(false);
      click('[data-act="next"]');
      await flush();
      expect(document.querySelector('.bzrv-cs-quiz-done')).toBeTruthy();
      s.destroy();
    } finally {
      rand.mockRestore();
    }
  });

  it('关：选项按原顺序展示', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, reviewRatingKeys: '1234', reviewSpeak: true, shuffleQuestions: false, shuffleOptions: false }));
    const questions = [{ question: '产物？', options: ['氧气', '氮气'], correctIndices: [0] }];
    const it = item({ card: { key: 'k', bookTitle: '书', text: '正文', mode: 'quiz' } as never });
    const s = new CardSession({
      app: {} as never, host: host(), queue: [it], mode: 'quiz', onRate: vi.fn(async () => undefined), onExit: vi.fn(),
      loadQuiz: async () => questions,
    });
    s.start();
    await flush();
    const texts = Array.from(document.querySelectorAll('.bzrv-cs-opt .bzrv-cs-opt-t')).map((el) => el.textContent);
    expect(texts).toEqual(['氧气', '氮气']);
    s.destroy();
  });
});

describe('卡片会话 · A-D 键选选项（review 第 4 条）', () => {
  it('A-D 与 1-4 一致选中对应选项（大小写都认）', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, reviewRatingKeys: '1234', reviewSpeak: true, shuffleQuestions: false, shuffleOptions: false }));
    const questions = [
      { question: '第一题', options: ['甲', '乙', '丙', '丁'], correctIndices: [1] },
      { question: '第二题', options: ['甲', '乙', '丙', '丁'], correctIndices: [2] },
    ];
    const it = item({ card: { key: 'k', bookTitle: '书', text: '正文', mode: 'quiz' } as never });
    const s = new CardSession({
      app: {} as never, host: host(), queue: [it], mode: 'quiz', ratio: 1, onRate: vi.fn(async () => undefined), onExit: vi.fn(),
      loadQuiz: async () => questions,
    });
    s.start();
    await flush();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    await flush();
    let opts = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-cs-opt'));
    expect(opts[1].classList.contains('correct')).toBe(true);
    click('[data-act="next"]');
    await flush();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'C', bubbles: true }));
    await flush();
    opts = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-cs-opt'));
    expect(opts[2].classList.contains('correct')).toBe(true);
    s.destroy();
  });
});

describe('卡片会话 · 做题完成阶段评级键（2026-12-24 回归）', () => {
  function setup(ratingKeys = '1234') {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, reviewRatingKeys: ratingKeys, reviewSpeak: true, shuffleQuestions: false, shuffleOptions: false }));
    const questions = [{ question: '产物？', options: ['氧气', '氮气'], correctIndices: [0] }];
    const it = item({ card: { key: 'k', bookTitle: '书', text: '正文', mode: 'quiz' } as never });
    const onRate = vi.fn(async () => undefined);
    const s = new CardSession({ app: {} as never, host: host(), queue: [it], mode: 'quiz', onRate, onExit: vi.fn(), loadQuiz: async () => questions });
    return { s, it, onRate };
  }

  async function toDone(s: CardSession): Promise<void> {
    s.start();
    await flush();
    click('.bzrv-cs-opt');
    click('[data-act="next"]');
    await flush();
  }

  it('全部答完后按 3 直接记「一般」（不再被只认 Enter 的分支吞掉）', async () => {
    const { s, it, onRate } = setup();
    await toDone(s);
    expect(document.querySelector('.bzrv-cs-quiz-done')).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    await flush();
    expect(onRate).toHaveBeenCalledWith(it, 'good');
    s.destroy();
  });

  it('自定义评级键同样生效（asdf → d = 一般）', async () => {
    const { s, it, onRate } = setup('asdf');
    await toDone(s);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }));
    await flush();
    expect(onRate).toHaveBeenCalledWith(it, 'good');
    s.destroy();
  });

  it('Enter 仍按正确率推荐难度结算（全对 → 简单）', async () => {
    const { s, it, onRate } = setup();
    await toDone(s);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(onRate).toHaveBeenCalledWith(it, 'easy');
    s.destroy();
  });
});