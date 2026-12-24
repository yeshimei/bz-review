// @vitest-environment jsdom
/**
 * 选项打乱纯函数（2026-12-24 作者定）：
 * 设置「打乱选项顺序」默认开 → 展示副本的选项是原题的排列，correctIndices 跟着重映射；
 * 原题对象不动（答对出库要靠原题匹配）。
 */
import { describe, expect, it } from 'vitest';

import { originOfQuestion, shuffleQuestionOptions, shuffleQuizOptions } from '../src/review/quiz-option-shuffle';
import { DEFAULT_SETTINGS } from '../src/settings';
import type { QuizQuestion } from '../src/review/quiz-core/manager';

function q(over: Partial<QuizQuestion> = {}): QuizQuestion {
  return {
    question: '光合作用把什么转成化学能？',
    options: ['甲', '乙', '丙', '丁'],
    correctIndices: [0],
    ...over,
  };
}

describe('选项打乱 · 纯函数', () => {
  it('随机源恒 0：按 Fisher-Yates 得 [1,2,3,0]，单选正确项重映射到 3，原题不被改', () => {
    const src = q();
    const out = shuffleQuestionOptions(src, () => 0);
    expect(out.options).toEqual(['乙', '丙', '丁', '甲']);
    expect(out.correctIndices).toEqual([3]);
    expect(out.question).toBe(src.question);
    expect(src.options).toEqual(['甲', '乙', '丙', '丁']);
    expect(src.correctIndices).toEqual([0]);
    expect(originOfQuestion(out)).toBe(src);
    expect(out).not.toBe(src);
  });

  it('多选：正确项集合重映射后升序', () => {
    const src = q({ correctIndices: [0, 2] });
    const out = shuffleQuestionOptions(src, () => 0);
    // 原 2（丙）→ 新 1；原 0（甲）→ 新 3
    expect(out.correctIndices).toEqual([1, 3]);
    expect(out.options[1]).toBe('丙');
    expect(out.options[3]).toBe('甲');
  });

  it('少于两个选项原样返回同一对象', () => {
    const src = q({ options: ['唯一'], correctIndices: [0] });
    expect(shuffleQuestionOptions(src, () => 0)).toBe(src);
  });

  it('随机源抽出来还是原顺序时，也强制换一次位置（开关不会显得没生效）', () => {
    const src = q();
    const out = shuffleQuestionOptions(src, () => 0.999);
    expect(out.options).not.toEqual(src.options);
    expect([...out.options].sort()).toEqual([...src.options].sort());
    expect(out.options[out.correctIndices[0]]).toBe('甲');
  });

  it('选项自带「A. 」「B、」前缀：打乱后去掉前缀，字母按新位置重发', () => {
    const src = q({ options: ['A. 甲', 'B、乙', 'C. 丙', 'D. 丁'], correctIndices: [0] });
    const out = shuffleQuestionOptions(src, () => 0);
    expect(out.options).toEqual(['乙', '丙', '丁', '甲']);
    expect(out.correctIndices).toEqual([3]);
  });

  it('多次随机：顺序会变，不会永远等于原顺序', () => {
    const src = q();
    let same = 0;
    for (let i = 0; i < 100; i++) {
      const out = shuffleQuestionOptions(src);
      if (out.options.every((o, j) => o === src.options[j])) same++;
    }
    expect(same).toBeLessThan(100);
  });

  it('shuffleQuizOptions：关 → 原题引用；开 → 逐题副本且不污染原列表', () => {
    const list = [q(), q({ question: '第二题', correctIndices: [1] })];
    const off = shuffleQuizOptions(list, false, () => 0);
    expect(off[0]).toBe(list[0]);
    const on = shuffleQuizOptions(list, true, () => 0);
    expect(on[0]).not.toBe(list[0]);
    expect(on[1].options).toEqual(['乙', '丙', '丁', '甲']);
    expect(on[1].options[on[1].correctIndices[0]]).toBe('乙');
    expect(list[0].options).toEqual(['甲', '乙', '丙', '丁']);
  });

  it('默认设置：shuffleOptions 默认开', () => {
    expect(DEFAULT_SETTINGS.shuffleOptions).toBe(true);
  });
});

// review 第 6 条（2026-12-24）：存量解析按字母/位次指选项，打乱后对不上 → 这类题保持原选项顺序
describe('选项打乱 · 解析用字母/位次指选项的题不打乱', () => {
  const refExplains = [
    '所以 D 错。',
    '故 C 正确，A、B 都错。',
    '选项 B 正确，选项 C 错误。',
    '第 3、4 项与原文相反。',
    '第2项与原文不符。',
    'Option B is wrong.',
    'The answer is C because D is false.',
  ];
  for (const explain of refExplains) {
    it(`解析指代选项 → 保持原顺序：${explain}`, () => {
      const src = q({ explain });
      const out = shuffleQuestionOptions(src, () => 0);
      expect(out).toBe(src);
      expect(out.options).toEqual(['甲', '乙', '丙', '丁']);
      expect(out.correctIndices).toEqual([0]);
    });
  }

  it('解析不指代选项（含维生素D、DNA 这类词）→ 正常打乱', () => {
    for (const explain of ['维生素D有助于钙吸收。', 'DNA 主要分布在细胞核内。', '光合作用把光能转成化学能。']) {
      const src = q({ explain });
      const out = shuffleQuestionOptions(src, () => 0);
      expect(out).not.toBe(src);
      expect(out.options).toEqual(['乙', '丙', '丁', '甲']);
    }
  });

  it('shuffleQuizOptions 整份题单：旧解析题保留原引用，其余题照常打乱', () => {
    const legacy = q({ question: '旧题', explain: '所以 D 错。' });
    const fresh = q({ question: '新题', explain: '光能转成化学能。' });
    const out = shuffleQuizOptions([legacy, fresh], true, () => 0);
    expect(out[0]).toBe(legacy);
    expect(out[1]).not.toBe(fresh);
    expect(out[1].options).toEqual(['乙', '丙', '丁', '甲']);
  });
});