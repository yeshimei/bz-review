/**
 * 选择题选项打乱（2026-12-24 作者定，QQ 频道反馈第 4 条里唯一采纳的部分）。
 *
 * 设置「打乱选项顺序」默认开：三种做题界面（复习卡片里的做题卡、做题冲刺、做题练习）
 * 展示每道选择题时把选项顺序随机重排一次，correctIndices 跟着重映射。
 *
 * 只做「展示副本」，不动题库里存的题：答对出库靠原题内容匹配
 * （manager.sameQuestion 逐项比对 options / correctIndices），副本用 `_origin` 指回原题。
 */
import type { QuizQuestion } from './quiz-core/manager';

/** 去掉选项文本自带的「A. 」「B、」「(C)」这类序号前缀（模型出题常带） */
function stripOptionLabel(text: string): string {
  const s = String(text ?? '');
  const m = s.match(/^([A-Da-d])\s*[.、:：)）]\s*/) ?? s.match(/^\(([A-Da-d])\)\s*/);
  return (m ? s.slice(m[0].length) : s).trim();
}

/** 展示副本对应的原题（没有副本链时就是它自己） */
export function originOfQuestion(q: QuizQuestion): QuizQuestion {
  return q._origin ?? q;
}

/**
 * 生成一道题的「选项打乱」展示副本。
 * - 少于 2 个选项：原样返回（返回同一对象）。
 * - 随机源抽出来的排列正好等于原顺序时，强制交换最后两项——否则用户会觉得开关没生效。
 * - 选项文本的前缀序号会被去掉：重排后字母按新位置重发，不能出现 B 排在第一位还写着「A.」。
 * - 原题对象不被修改。
 */
export function shuffleQuestionOptions(q: QuizQuestion, rand: () => number = Math.random): QuizQuestion {
  const n = q.options?.length ?? 0;
  if (n < 2) return q;
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.every((v, i) => v === i)) {
    [order[n - 1], order[n - 2]] = [order[n - 2], order[n - 1]];
  }
  const pos = new Map<number, number>();
  order.forEach((orig, cur) => pos.set(orig, cur));
  const options = order.map((i) => stripOptionLabel(q.options[i]));
  const correctIndices = q.correctIndices
    .map((i) => pos.get(i))
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => a - b);
  return { ...q, options, correctIndices, _origin: originOfQuestion(q) };
}

/** 整份题单按开关处理：关 → 原引用不动；开 → 逐题生成展示副本 */
export function shuffleQuizOptions(
  list: readonly QuizQuestion[],
  on: boolean,
  rand: () => number = Math.random,
): QuizQuestion[] {
  if (!on) return [...list];
  return list.map((q) => shuffleQuestionOptions(q, rand));
}