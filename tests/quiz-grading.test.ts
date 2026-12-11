/**
 * 做题判分（review/quiz-core/grading.ts）：单选 / 多选共用同一套集合全等判定。
 * 少选、漏选、多选错都算错；全选对才算对。手动卡与 AI 卡走同一条路径。
 */
import { describe, expect, it } from 'vitest';
import { gradeQuizPick } from '../src/review/quiz-core/grading';
import { parseCardQuiz } from '../src/review/card-quiz';

const reply = (questions: unknown[]) => JSON.stringify({ questions });

describe('gradeQuizPick：单选', () => {
  it('选对正确项判对', () => {
    expect(gradeQuizPick([1], [1])).toBe(true);
  });
  it('选错正确项判错', () => {
    expect(gradeQuizPick([0], [1])).toBe(false);
  });
});

describe('gradeQuizPick：多选（正确项 [0, 2]）', () => {
  it('全选对判对', () => {
    expect(gradeQuizPick([0, 2], [0, 2])).toBe(true);
    expect(gradeQuizPick([2, 0], [0, 2])).toBe(true); // 顺序不敏感
  });
  it('漏选 / 少选判错', () => {
    expect(gradeQuizPick([0], [0, 2])).toBe(false);
    expect(gradeQuizPick([2], [0, 2])).toBe(false);
  });
  it('多选错项判错', () => {
    expect(gradeQuizPick([0, 2, 3], [0, 2])).toBe(false);
    expect(gradeQuizPick([0, 1], [0, 2])).toBe(false);
  });
  it('混选错项判错', () => {
    expect(gradeQuizPick([1, 3], [0, 2])).toBe(false);
  });
  it('重复勾选去重后再比', () => {
    expect(gradeQuizPick([0, 0, 2], [0, 2])).toBe(true);
  });
});

describe('解析层保留多选正确项', () => {
  it('correctIndices 多值原样保留并去重', () => {
    const q = parseCardQuiz(reply([{ question: '题', options: ['A', 'B', 'C', 'D'], correctIndices: [2, 0, 0] }]))?.[0];
    expect(q).toBeTruthy();
    expect(q?.correctIndices.slice().sort((a, b) => a - b)).toEqual([0, 2]);
  });
});
