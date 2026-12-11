/**
 * 2026-12-12 用户要求：做题设置里给「单选题占比」（一半 / 全部，默认全部）。
 * 钉住两条出题链路（做题家批量、划线做题卡）都把设置带进提示词。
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

describe('做题家提示词：单选题占比', () => {
  it('默认（all，允许多选）也只出单选题，不再写「可以是单选或多选」', () => {
    const p = gen.buildPrompt('笔记正文', true, 5, 'medium', 'all');
    expect(p).toContain('有且仅有一个正确答案');
    expect(p).not.toContain('可以是单选题或多选题');
    expect(p).not.toContain('各占一半');
  });

  it('half：明确要求单选与多选各半，单选不少于一半', () => {
    const p = gen.buildPrompt('笔记正文', true, 5, 'medium', 'half');
    expect(p).toContain('各占一半');
    expect(p).toContain('单选题不少于一半');
  });

  it('允许多选关闭时即使选 half 也全是单选', () => {
    const p = gen.buildPrompt('笔记正文', false, 5, 'medium', 'half');
    expect(p).toContain('有且仅有一个正确答案');
    expect(p).not.toContain('各占一半');
  });

  it('批量提示词同口径', () => {
    const all = gen.buildBatchPrompt([{ id: 'a.md', content: '正文' }], true, 3, 'easy', 'all');
    expect(all).toContain('单选题（四选一）');
    const half = gen.buildBatchPrompt([{ id: 'a.md', content: '正文' }], true, 3, 'easy', 'half');
    expect(half).toContain('各占一半');
  });
});

describe('划线做题卡提示词：单选题占比', () => {
  const card = { bookTitle: '围城', chapterTitle: '第一章', text: '城里的人想出去，城外的人想进来。' } as any;

  it('默认全部：只允许一个正确答案', () => {
    withSettings({ enableMultipleChoice: true, quizSingleShare: 'all', difficulty: '' });
    const p = buildCardQuizPrompt(card, 3);
    expect(p).toContain('有且只有一个正确答案');
    expect(p).not.toContain('各占一半');
  });

  it('选一半：允许多选但单选不少于一半', () => {
    withSettings({ enableMultipleChoice: true, quizSingleShare: 'half', difficulty: '' });
    const p = buildCardQuizPrompt(card, 3);
    expect(p).toContain('各占一半');
    expect(p).toContain('单选题不少于一半');
  });

  it('多选关闭：仍只出单选题', () => {
    withSettings({ enableMultipleChoice: false, quizSingleShare: 'half', difficulty: '' });
    const p = buildCardQuizPrompt(card, 3);
    expect(p).toContain('有且只有一个正确答案');
    expect(p).not.toContain('各占一半');
  });
});
