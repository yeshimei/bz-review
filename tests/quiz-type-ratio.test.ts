/**
 * 2026-12-12 口径收口：AI 出题题型比例是固定的——
 * 允许多选时单选题固定占一半、其余多选；关掉多选则全部单选。题型比例不是设置项，
 * 没有「全部单选」可选。复习取题数量是另一个独立设置（quizReviewScope），不在此钉住。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { QuestionGenerator } from '../src/review/quiz-core/generator';
import { buildCardQuizPrompt } from '../src/review/card-quiz';
import { setSettingsProvider } from '../src/core/settings-provider';
import type BzSettings from '../src/settings';

const gen = new QuestionGenerator();

function withSettings(patch: Partial<BzSettings>): void {
  setSettingsProvider(() => ({ ...patch }) as BzSettings);
}

afterEach(() => {
  setSettingsProvider(() => ({}) as BzSettings);
});

describe('做题家提示词：固定题型比例', () => {
  it('允许多选：单选固定占一半，其余多选', () => {
    const p = gen.buildPrompt('笔记正文', true, 5, 'medium');
    expect(p).toContain('单选题固定占一半');
    expect(p).not.toContain('全部单选题');
  });

  it('关掉多选：全部单选，每题一个正确答案，不再写一半多选', () => {
    const p = gen.buildPrompt('笔记正文', false, 5, 'medium');
    expect(p).toContain('每题有且仅有一个正确答案');
    expect(p).not.toContain('单选题固定占一半');
  });

  it('批量提示词同口径：多选开 → 各半，多选关 → 全单选', () => {
    const on = gen.buildBatchPrompt([{ id: 'a.md', content: '正文' }], true, 3, 'easy');
    expect(on).toContain('单选题固定占一半');
    const off = gen.buildBatchPrompt([{ id: 'a.md', content: '正文' }], false, 3, 'easy');
    expect(off).not.toContain('单选题固定占一半');
  });
});

describe('划线做题卡提示词：固定题型比例', () => {
  const card = { bookTitle: '围城', chapterTitle: '第一章', text: '城里的人想出去，城外的人想进来。' } as any;

  it('允许多选：单选固定占一半，其余多选', () => {
    withSettings({ enableMultipleChoice: true, difficulty: '' });
    const p = buildCardQuizPrompt(card, 3);
    expect(p).toContain('单选题固定占一半');
  });

  it('关掉多选：只允许一个正确答案', () => {
    withSettings({ enableMultipleChoice: false, difficulty: '' });
    const p = buildCardQuizPrompt(card, 3);
    expect(p).toContain('有且只有一个正确答案');
    expect(p).not.toContain('单选题固定占一半');
  });
});
