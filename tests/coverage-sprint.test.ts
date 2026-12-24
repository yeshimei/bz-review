// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({
  notice: (...a: unknown[]) => noticeFn(...a),
  notifyActionError: vi.fn(),
  beginNoticeMute: () => vi.fn(),
}));
const dialog = vi.fn(async () => 'cancel');
vi.mock('../src/core/flow-dialog', () => ({ openFlowDialog: (...a: unknown[]) => dialog(...a) }));
vi.mock('../src/review/motion', () => ({
  motionSprintReset: vi.fn(), motionSprintLoading: vi.fn(), motionQuestion: vi.fn(),
  motionResult: vi.fn(), motionSummary: vi.fn(), motionFailFlash: vi.fn(),
}));

import { SprintSession, accuracyToRating, CORRECT_JUMP_DELAY_MS } from '../src/review/sprint';
import { setSettingsProvider } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';
import type { ReviewItem } from '../src/review/data';
import type { QuizQuestion } from '../src/review/quiz-core/manager';

function item(id: string, name = id): ReviewItem {
  return {
    id, kind: 'note', filePath: `notes/${id}.md`, name, reviewStart: new Date().toISOString(),
    stage: 2, phase: 'fsrs', stability: 3, difficulty: 0.3, reviewHistory: [], totalReviews: 0,
    averageConfidence: 0, nextReviewDate: new Date().toISOString(), lastReviewed: null,
    lastDifficulty: null, completed: false,
  } as ReviewItem;
}

function quizQ(text: string, opts: string[], correct: number[], explain = ''): QuizQuestion {
  return { question: text, options: opts, correctIndices: correct, explain } as QuizQuestion;
}

function host(): HTMLElement {
  const h = document.createElement('div');
  document.body.appendChild(h);
  return h;
}

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20));
  await Promise.resolve();
};

function base(queue: ReviewItem[], over: Record<string, unknown> = {}): any {
  return {
    app: {} as never,
    host: host(),
    queue,
    mode: 'round',
    quiz: null,
    fetchQuestions: vi.fn(async () => [quizQ('q', ['a', 'b'], [0])]),
    onPassed: vi.fn(async () => new Date(Date.now() + 86400000).toISOString()),
    onFailed: vi.fn(async () => undefined),
    onExit: vi.fn(),
    ...over,
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  dialog.mockReset().mockResolvedValue('cancel');
  // 原有用例按「选项不打乱、题序不打乱、全部题量」的口径写：钉住关；
  // 选项打乱 / 题序打乱 / 一半题量的用例在各自 it 里再打开
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, shuffleOptions: false, shuffleQuestions: false, quizReviewScope: 'all' }));
});

describe('冲刺 · 评级与基础流程', () => {
  it('正确率映射', () => {
    expect(accuracyToRating(95)).toBe('easy');
    expect(accuracyToRating(75)).toBe('good');
    expect(accuracyToRating(55)).toBe('hard');
    expect(accuracyToRating(20)).toBe('again');
  });

  it('单篇答对：有解析时停住，下一题后通过并进结算', async () => {
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => [quizQ('晒太阳？', ['光', '暗'], [0], '光合作用')]) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    expect(document.body.textContent).toContain('晒太阳');
    document.querySelector<HTMLElement>('.bzrv-sprint-opt')?.click();
    await flush();
    expect(opts.onPassed).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('[data-action="note"]')?.click();
    await flush();
    expect(opts.onPassed).toHaveBeenCalled();
    expect(document.querySelector('[data-action="done"]')).toBeNull();
    document.querySelector<HTMLElement>('[data-action="next"]')?.click();
    await flush();
    expect(document.querySelector('[data-action="done"]')).toBeTruthy();
    document.querySelector<HTMLElement>('[data-action="done"]')?.click();
    await flush();
    expect(await p).toBe('done');
    expect(opts.onExit).toHaveBeenCalled();
  });

  it('答错即结束并打开原文', async () => {
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => [quizQ('q', ['a', 'b'], [0])]) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    const all = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-sprint-opt'));
    all[1].click();
    await flush();
    document.querySelector<HTMLElement>('[data-action="note"]')?.click();
    await flush();
    expect(opts.onFailed).toHaveBeenCalled();
    expect(await p).toBe('fail');
  });

  it('多选提交与空选提示', async () => {
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => [quizQ('多选', ['a', 'b', 'c'], [0, 1], '解析')]) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    document.querySelector<HTMLElement>('[data-action="submit"]')?.click();
    expect(noticeFn).toHaveBeenCalled();
    const optsEls = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-sprint-opt'));
    optsEls[0].click();
    optsEls[1].click();
    document.querySelector<HTMLElement>('[data-action="submit"]')?.click();
    await flush();
    document.querySelector<HTMLElement>('[data-action="note"]')?.click();
    await flush();
    expect(opts.onPassed).toHaveBeenCalled();
    s.destroy();
    await p;
  });

  it('无题库时提示并剔出本轮', async () => {
    const opts = base([item('a'), item('b')], {
      fetchQuestions: vi.fn(async (it: ReviewItem) => (it.id === 'a' ? [] : [quizQ('q', ['a'], [0], 'x')])),
    });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    expect(document.body.textContent).toContain('q');
    s.destroy();
    await p;
  });

  it('取题返回 null 也跳过', async () => {
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => null) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    document.querySelector<HTMLElement>('[data-action="done"]')?.click();
    expect(await p).toBe('done');
  });
});

describe('冲刺 · 跳过与退出', () => {
  it('跳过当前篇移到队尾并继续', async () => {
    const opts = base([item('a'), item('b')]);
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    document.querySelector<HTMLElement>('[data-action="skip"]')?.click();
    await flush();
    expect(document.body.textContent).toContain('q');
    expect(s.remainingCount).toBeGreaterThanOrEqual(0);
    s.destroy();
    await p;
  });

  it('只剩自己时跳过一次直接结算', async () => {
    const opts = base([item('a')]);
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    document.querySelector<HTMLElement>('[data-action="skip"]')?.click();
    await flush();
    expect(document.querySelector('[data-action="done"]')).toBeTruthy();
    document.querySelector<HTMLElement>('[data-action="done"]')?.click();
    await flush();
    expect(await p).toBe('done');
  });

  it('退出按钮直接结束；ESC 走确认框取消', async () => {
    const opts = base([item('a')]);
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    s.requestQuit();
    expect(dialog).toHaveBeenCalled();
    document.querySelector<HTMLElement>('[data-action="quit"]')?.click();
    await flush();
    expect(await p).toBe('quit');
  });

  it('确认框确认放弃后结束', async () => {
    dialog.mockResolvedValue('quit');
    const opts = base([item('a')]);
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    s.requestQuit();
    await flush();
    expect(await p).toBe('quit');
  });
});

describe('冲刺 · 键盘与模式', () => {
  it('数字键答题，输入框与按钮焦点不劫持', async () => {
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => [quizQ('q', ['a', 'b'], [0], '解释')]) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    await flush();
    expect(opts.onFailed).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(opts.onPassed).toHaveBeenCalled();
    s.destroy();
    await p;
  });

  it('single / redo 模式的结果文案', async () => {
    const one = base([item('a')], { mode: 'single', fetchQuestions: vi.fn(async () => [quizQ('q', ['a'], [0], 'x')]) });
    const s1 = new SprintSession(one);
    const p1 = s1.start();
    await flush();
    document.querySelector<HTMLElement>('.bzrv-sprint-opt')?.click();
    await flush();
    document.querySelector<HTMLElement>('[data-action="note"]')?.click();
    await flush();
    expect(document.body.textContent).toContain('完成');
    s1.destroy();
    await p1;

    const redo = base([item('b')], { mode: 'redo', fetchQuestions: vi.fn(async () => [quizQ('q', ['a'], [0], 'x')]) });
    const s2 = new SprintSession(redo);
    const p2 = s2.start();
    await flush();
    document.querySelector<HTMLElement>('.bzrv-sprint-opt')?.click();
    await flush();
    document.querySelector<HTMLElement>('[data-action="note"]')?.click();
    await flush();
    expect(document.body.textContent).toContain('重做');
    s2.destroy();
    await p2;
  });

  it('重复 start 直接 quit，destroy 幂等', async () => {
    const opts = base([item('a')]);
    const s = new SprintSession(opts);
    expect(s.mode).toBe('round');
    const p = s.start();
    await flush();
    expect(s.current).toBeTruthy();
    s.destroy();
    expect(await p).toBe('quit');
    expect(await s.start()).toBe('quit');
  });
});

describe('冲刺 · 自动跳题', () => {
  it('答对无解析时 0.8 秒自动进下一题', async () => {
    vi.useFakeTimers();
    try {
      const opts = base([item('a')], { fetchQuestions: vi.fn(async () => [quizQ('q1', ['a'], [0]), quizQ('q2', ['b'], [0])]) });
      const s = new SprintSession(opts);
      const p = s.start();
      await Promise.resolve(); await Promise.resolve();
      document.querySelector<HTMLElement>('.bzrv-sprint-opt')?.click();
      await vi.advanceTimersByTimeAsync(CORRECT_JUMP_DELAY_MS + 10);
      expect(document.body.textContent).toContain('q2');
      s.destroy();
      await p;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('冲刺 · 选项打乱（2026-12-24）', () => {
  it('开：选项顺序打乱，判分按重映射后的索引；答对出库按原题匹配', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, shuffleOptions: true }));
    const rand = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const question = { ...quizQ('产物？', ['氧气', '氮气'], [0], '解析'), notePath: 'notes/a.md' };
      const removeQuestion = vi.fn(async () => undefined);
      const opts = base([item('a')], {
        fetchQuestions: vi.fn(async () => [question]),
        quiz: { manager: { removeQuestion } },
      });
      const s = new SprintSession(opts);
      const p = s.start();
      await flush();
      const texts = Array.from(document.querySelectorAll('.bzrv-sprint-opt .t')).map((el) => el.textContent);
      expect(texts).toEqual(['氮气', '氧气']);
      // 正确答案「氧气」在 index 1
      document.querySelectorAll<HTMLElement>('.bzrv-sprint-opt')[1].click();
      await flush();
      expect(removeQuestion).toHaveBeenCalledWith(opts.app, 'notes/a.md', {
        question: question.question,
        options: question.options,
        correctIndices: question.correctIndices,
      });
      document.querySelector<HTMLElement>('[data-action="note"]')?.click();
      await flush();
      expect(opts.onPassed).toHaveBeenCalled();
      s.destroy();
      await p;
    } finally {
      rand.mockRestore();
    }
  });

  it('关：选项按原顺序展示', async () => {
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => [quizQ('产物？', ['氧气', '氮气'], [0], '解析')]) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    const texts = Array.from(document.querySelectorAll('.bzrv-sprint-opt .t')).map((el) => el.textContent);
    expect(texts).toEqual(['氧气', '氮气']);
    s.destroy();
    await p;
  });
});

// review 第 1、2 条（2026-12-24）：做题冲刺也吃「打乱出题顺序」与「复习时显示的题目（一半）」
describe('冲刺 · 题序打乱与一半题量', () => {
  const three = () => [
    quizQ('q1', ['a', 'b'], [0]),
    quizQ('q2', ['a', 'b'], [0]),
    quizQ('q3', ['a', 'b'], [0]),
  ];

  it('打乱出题顺序默认开：题序按洗牌结果展示', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, shuffleOptions: false }));
    const rand = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const opts = base([item('a')], { fetchQuestions: vi.fn(async () => three()) });
      const s = new SprintSession(opts);
      const p = s.start();
      await flush();
      // 3 题 rand=0 → [q2, q3, q1]
      expect(s.current?.questions.map((q: QuizQuestion) => q.question)).toEqual(['q2', 'q3', 'q1']);
      expect(document.querySelector('.bzrv-sprint-qtext')?.textContent).toBe('q2');
      s.destroy();
      await p;
    } finally {
      rand.mockRestore();
    }
  });

  it('打乱出题顺序关：题序保持', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, shuffleOptions: false, shuffleQuestions: false, quizReviewScope: 'all' }));
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => three()) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    expect(s.current?.questions.map((q: QuizQuestion) => q.question)).toEqual(['q1', 'q2', 'q3']);
    s.destroy();
    await p;
  });

  it('复习时显示的题目=一半：4 题只做 2 题，题号显示 1/2', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, shuffleOptions: false, shuffleQuestions: false, quizReviewScope: 'half' }));
    const four = [...three(), quizQ('q4', ['a', 'b'], [0])];
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => four) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    expect(s.current?.questions).toHaveLength(2);
    expect(document.querySelector('.bzrv-sprint-progress')?.textContent).toBe('1/2');
    s.destroy();
    await p;
  });

  it('复习时显示的题目=全部（默认）：4 题全做', async () => {
    setSettingsProvider(() => ({ ...DEFAULT_SETTINGS, shuffleOptions: false, shuffleQuestions: false }));
    const four = [...three(), quizQ('q4', ['a', 'b'], [0])];
    const opts = base([item('a')], { fetchQuestions: vi.fn(async () => four) });
    const s = new SprintSession(opts);
    const p = s.start();
    await flush();
    expect(s.current?.questions).toHaveLength(4);
    expect(document.querySelector('.bzrv-sprint-progress')?.textContent).toBe('1/4');
    s.destroy();
    await p;
  });
});