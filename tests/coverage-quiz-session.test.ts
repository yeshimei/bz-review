// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { setApp } from '../src/core/app';
import { QuizMasterUI } from '../src/review/quiz-core/session';
import type { QuizQuestion } from '../src/review/quiz-core/manager';

function q(over: Partial<QuizQuestion> = {}): QuizQuestion {
  return {
    question: '光合作用把什么转成化学能？',
    options: ['光能', '水', '二氧化碳', '氧气'],
    correctIndices: [0],
    explain: '光能 → 化学能。',
    ...over,
  };
}

const app = {
  vault: {
    getAbstractFileByPath: vi.fn(() => null),
    read: vi.fn(async () => ''),
  },
} as never;

beforeEach(() => {
  document.body.innerHTML = '';
  setApp(app as never);
  QuizMasterUI.settings = { shuffleQuestions: false, enableMultipleChoice: true, shuffleOptions: false };
});

describe('做题会话 · QuizMasterUI 全链路', () => {
  it('单选答对：亮正确项、解析出现、下一题进结算', async () => {
    const ui = new QuizMasterUI();
    const done = vi.fn();
    ui.startReviewSession({ questions: [q()], onComplete: done });
    expect(ui.mask).toBeTruthy();
    const opt = document.querySelector<HTMLElement>('.quiz-option-btn[data-index="0"]')!;
    opt.click();
    expect(opt.classList.contains('correct')).toBe(true);
    expect(ui.popup?.querySelector('.bzrv-quiz-explain')?.textContent).toContain('光能');
    const next = ui.popup?.querySelector<HTMLButtonElement>('.quiz-next-btn');
    expect(next).toBeTruthy();
    next!.click();
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ correct: 1, wrong: 0, total: 1, accuracy: 100 }));
    ui.close();
  });

  it('单选答错：正确答案标绿、错项标红、计数入 wrong', async () => {
    const ui = new QuizMasterUI();
    const done = vi.fn();
    ui.startReviewSession({ questions: [q({ correctIndices: [1], explain: undefined })], onComplete: done });
    const wrong = document.querySelector<HTMLElement>('.quiz-option-btn[data-index="0"]')!;
    const right = document.querySelector<HTMLElement>('.quiz-option-btn[data-index="1"]')!;
    wrong.click();
    expect(wrong.classList.contains('wrong')).toBe(true);
    expect(right.classList.contains('correct')).toBe(true);
    ui.popup?.querySelector<HTMLButtonElement>('.quiz-next-btn')!.click();
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ correct: 0, wrong: 1, total: 1, accuracy: 0 }));
    ui.close();
  });

  it('多选：切换选中、零选择提示、提交正确', async () => {
    const ui = new QuizMasterUI();
    const done = vi.fn();
    ui.startReviewSession({
      questions: [q({ correctIndices: [0, 2], explain: '两个都对' })],
      onComplete: done,
    });
    const submit = document.querySelector<HTMLButtonElement>('.quiz-submit-btn')!;
    submit.click(); // 零选择 → 提示，不结算
    expect(done).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('.quiz-option-btn[data-index="0"]')!.click();
    document.querySelector<HTMLElement>('.quiz-option-btn[data-index="1"]')!.click();
    document.querySelector<HTMLElement>('.quiz-option-btn[data-index="1"]')!.click(); // 取消
    document.querySelector<HTMLElement>('.quiz-option-btn[data-index="2"]')!.click();
    submit.click();
    expect(done).not.toHaveBeenCalled();
    const next = ui.popup?.querySelector<HTMLButtonElement>('.quiz-next-btn');
    next!.click();
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ correct: 1, total: 1 }));
    ui.close();
  });

  it('键盘 1-4 选择、Enter 提交/下一题，不影响输入框', async () => {
    const ui = new QuizMasterUI();
    const done = vi.fn();
    ui.startReviewSession({ questions: [q({ explain: '解析' })], onComplete: done });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    expect(document.querySelector('.quiz-option-btn[data-index="0"]')?.classList.contains('correct')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(ui.popup?.querySelector('.quiz-next-btn')).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(done).toHaveBeenCalled();
    ui.close();
  });

  it('放弃确认框：先取消，再确认才结算', async () => {
    const ui = new QuizMasterUI();
    const done = vi.fn();
    ui.startReviewSession({ questions: [q(), q({ question: '第二题' })], onComplete: done });
    ui.finishQuiz();
    await new Promise((r) => setTimeout(r, 20));
    // 取消
    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => /继续做题/.test(b.textContent ?? ''));
    expect(cancel).toBeTruthy();
    cancel!.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(done).not.toHaveBeenCalled();
    ui.finishQuiz();
    await new Promise((r) => setTimeout(r, 20));
    const quit = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => /放弃/.test(b.textContent ?? ''));
    quit!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(done).toHaveBeenCalled();
    expect(ui._sessionActive).toBe(false);
  });

  it('无 notePath 答对、带 explain 时走下一题；close 防御性结算', async () => {
    const ui = new QuizMasterUI();
    const done = vi.fn();
    ui.startReviewSession({ questions: [q({ notePath: undefined, explain: '有解析' })], onComplete: done });
    document.querySelector<HTMLElement>('.quiz-option-btn[data-index="0"]')!.click();
    ui.close();
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ correct: 1 }));
  });
});

describe('做题会话 · 选项打乱（2026-12-24）', () => {
  it('开：选项按打乱后的顺序展示，正确项重映射后判对，答对出库按原题匹配', async () => {
    const rand = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      QuizMasterUI.settings = { shuffleQuestions: false, enableMultipleChoice: true, shuffleOptions: true };
      const ui = new QuizMasterUI();
      const done = vi.fn();
      const question = q({ notePath: 'notes/biology.md' });
      const removeSpy = vi.spyOn(ui.manager, 'removeQuestion').mockResolvedValue(undefined);
      ui.startReviewSession({ questions: [question], onComplete: done });
      const texts = Array.from(document.querySelectorAll('.bzrv-quiz-option-text')).map((el) => el.textContent);
      expect(texts).toEqual(['水', '二氧化碳', '氧气', '光能']);
      // 「光能」被挪到第 4 位（index 3）
      const btn = document.querySelector<HTMLElement>('.quiz-option-btn[data-index="3"]')!;
      btn.click();
      expect(btn.classList.contains('correct')).toBe(true);
      // 出库仍按原题（未打乱的 options / correctIndices）匹配
      expect(removeSpy).toHaveBeenCalledWith(app, 'notes/biology.md', {
        question: question.question,
        options: question.options,
        correctIndices: question.correctIndices,
      });
      expect(question.options).toEqual(['光能', '水', '二氧化碳', '氧气']);
      ui.close();
    } finally {
      rand.mockRestore();
    }
  });

  it('关：选项按题库原顺序展示', async () => {
    const ui = new QuizMasterUI();
    ui.startReviewSession({ questions: [q()], onComplete: vi.fn() });
    const texts = Array.from(document.querySelectorAll('.bzrv-quiz-option-text')).map((el) => el.textContent);
    expect(texts).toEqual(['光能', '水', '二氧化碳', '氧气']);
    ui.close();
  });
});