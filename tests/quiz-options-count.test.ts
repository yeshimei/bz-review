/**
 * 手动做题卡 2–4 个选项（2026-12-12 清单第 7 行）：
 * 解析层收录 2/3/4 个选项，拒收 1 个 / 5 个、空选项与越界正确项。
 */
import { describe, expect, it } from 'vitest';
import { parseCardQuiz } from '../src/review/card-quiz';

const reply = (questions: unknown[]) => JSON.stringify({ questions });
const mk = (options: string[], correct: number[]) => ({ question: '一道题', options, correctIndices: correct });

describe('parseCardQuiz：选项数 2–4 才收录', () => {
  it('2 / 3 / 4 个选项都通过', () => {
    expect(parseCardQuiz(reply([mk(['A', 'B'], [0])]))).toHaveLength(1);
    expect(parseCardQuiz(reply([mk(['A', 'B', 'C'], [0])]))).toHaveLength(1);
    expect(parseCardQuiz(reply([mk(['A', 'B', 'C', 'D'], [0])]))).toHaveLength(1);
  });

  it('1 个或 5 个选项拒收', () => {
    expect(parseCardQuiz(reply([mk(['A'], [0])]))).toBeNull();
    expect(parseCardQuiz(reply([mk(['A', 'B', 'C', 'D', 'E'], [0])]))).toBeNull();
  });

  it('空选项拒收', () => {
    expect(parseCardQuiz(reply([{ question: '题', options: ['A', ''], correctIndices: [0] }]))).toBeNull();
  });

  it('越界正确项索引拒收', () => {
    expect(parseCardQuiz(reply([{ question: '题', options: ['A', 'B'], correctIndices: [2] }]))).toBeNull();
    expect(parseCardQuiz(reply([{ question: '题', options: ['A', 'B'], correctIndices: [-1] }]))).toBeNull();
  });
});
