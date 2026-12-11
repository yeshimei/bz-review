/**
 * 做题练习选题（2026-12-12 清单第 4 行 / 口径收口）：
 * - reviewBatchForScope：设置 quizReviewScope → pickRoundQuestions batch（half=-1 取一半，all=0 全部）；
 * - batch=-1 洗牌取一半；batch≤0 不限；batch>0 交错截断到 N。
 */
import { describe, expect, it } from 'vitest';
import { pickRoundQuestions, reviewBatchForScope } from '../src/review/quiz-panel-round';

const q = (n: number, note?: string) => ({
  question: `q${n}`,
  options: ['a', 'b'],
  correctIndices: [0],
  notePath: note,
});

describe('reviewBatchForScope：复习显示题量设置 → batch', () => {
  it('half → 洗牌取一半（-1）；all → 全部（0）', () => {
    expect(reviewBatchForScope('half')).toBe(-1);
    expect(reviewBatchForScope('all')).toBe(0);
  });
});

describe('pickRoundQuestions：本轮题量', () => {
  it('随机一半：偶数取半，奇数向上取整，不重复', () => {
    const six = pickRoundQuestions(Array.from({ length: 6 }, (_, i) => q(i, 'a.md')), -1, () => 0.5);
    expect(six).toHaveLength(3);
    expect(new Set(six.map((x) => x.question)).size).toBe(3);

    const five = pickRoundQuestions(Array.from({ length: 5 }, (_, i) => q(i)), -1, () => 0.5);
    expect(five).toHaveLength(3);
  });

  it('不限：全部带上，结果保相对次序', () => {
    const all = Array.from({ length: 5 }, (_, i) => q(i));
    expect(pickRoundQuestions(all, 0)).toHaveLength(5);
    expect(pickRoundQuestions(all, -99)).toHaveLength(5);
  });

  it('固定 N：按笔记交错后截断到 N 道', () => {
    const all = [q(0, 'a.md'), q(1, 'a.md'), q(2, 'b.md'), q(3, 'b.md')];
    expect(pickRoundQuestions(all, 2)).toHaveLength(2);
    expect(pickRoundQuestions(all, 10)).toHaveLength(4);
  });

  it('空题库返回空', () => {
    expect(pickRoundQuestions([], -1)).toEqual([]);
    expect(pickRoundQuestions([], 0)).toEqual([]);
  });
});
