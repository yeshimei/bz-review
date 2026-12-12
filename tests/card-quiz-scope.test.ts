/**
 * 划线卡做题的取题量（2026-12-12 用户反馈）：
 * 「复习时显示的题目 = 全部」必须让卡上题库整库全出，一半才抽样；
 * 旧「每轮抽题比例」不再决定题量（字段仅兼容老数据）。
 */
import { describe, expect, it } from 'vitest';
import { cardQuizRatioForScope, pickCardQuestions } from '../src/review/card-quiz';

const q = (n: number) => ({
  question: `q${n}`,
  options: ['a', 'b', 'c', 'd'],
  correctIndices: [0],
});

describe('cardQuizRatioForScope：复习题量设置 → 抽题比例', () => {
  it('全部 = 1（整库），一半 = 2（取半）', () => {
    expect(cardQuizRatioForScope('all')).toBe(1);
    expect(cardQuizRatioForScope('half')).toBe(2);
  });
});

describe('pickCardQuestions：划线卡本轮题量', () => {
  it('全部：3 道全出，不打乱时保持原顺序', () => {
    const out = pickCardQuestions([q(1), q(2), q(3)], cardQuizRatioForScope('all'), () => 0.5, false);
    expect(out.map((x) => x.question)).toEqual(['q1', 'q2', 'q3']);
  });

  it('全部：打乱只换顺序，不丢题', () => {
    const out = pickCardQuestions([q(1), q(2), q(3)], cardQuizRatioForScope('all'), () => 0.5, true);
    expect(out).toHaveLength(3);
    expect(new Set(out.map((x) => x.question)).size).toBe(3);
  });

  it('一半：3 道取 2 道，15 道取 8 道（向上取整）', () => {
    const three = pickCardQuestions([q(1), q(2), q(3)], cardQuizRatioForScope('half'), () => 0.5, false);
    expect(three).toHaveLength(2);
    const fifteen = pickCardQuestions(Array.from({ length: 15 }, (_, i) => q(i)), cardQuizRatioForScope('half'), () => 0.5, false);
    expect(fifteen).toHaveLength(8);
  });

  it('旧比例 1/3 仍可复现（3 道只取 1 道），但不参与复习题量', () => {
    const out = pickCardQuestions([q(1), q(2), q(3)], 3, () => 0.5, false);
    expect(out).toHaveLength(1);
  });
});
