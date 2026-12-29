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

/**
 * 解析里是否用字母（A-D / Option B）或位次（第 3 项 / 第 3、4 项）指代选项。
 *
 * review 第 6 条（2026-12-24）：选项重排后字母按新位置重发，存量题解析里的「所以 D 错」
 * 「第 3、4 项与原文相反」就会指错选项；新题已靠出题提示词要求不这么写，旧题不改写，
 * 命中这里指代的题保持原选项顺序（题序照常打乱），保证解析仍对得上。
 * 注意避开「维生素D」「DNA」这类正常词：字母必须紧邻选项语境词，且前后不是英文字母。
 */
const OPTION_REF_PATTERNS: RegExp[] = [
  // 中文：选项/答案/选 X
  /(?:选项|答案(?:是|为|应|选)?|故选|应选|选)\s*[A-D](?![A-Za-z])/,
  // 中文：X 选项 / X 正确 / X 错 / X 与原文…；A、B / A 和 B 并列
  /(?<![A-Za-z])[A-D]\s*(?:选项|项|正确|错误|对|错|符合|不符|成立|不成立|是|不是|与原文|两项)/,
  /(?<![A-Za-z])[A-D]\s*[、，,和与及]\s*[A-D](?![A-Za-z])/,
  // 中文位次：第 3 项 / 第 3、4 项 / 第三个选项
  /第\s*[1-4一二三四](?:\s*[、，,和与及]\s*[1-4一二三四])*\s*(?:项|个选项|个)/,
  // 英文：Option B / answer is C / B is wrong / the second option
  /\b(?:option|choice)\s+[A-D]\b/i,
  /\b(?:answer|choose|select|pick)\s*(?:is|:|：)?\s*[A-D]\b/i,
  /\b[A-D]\s+(?:is|are)\s+(?:wrong|incorrect|correct|false|true|right|not)\b/i,
  /\b(?:first|second|third|fourth)\s+(?:option|choice|statement)\b/i,
];

/** 解析是否用字母/位次指代选项（命中 → 该题不打乱选项，防解析对错位） */
export function explainReferencesOptions(explain: string | undefined): boolean {
  const text = String(explain ?? '');
  if (!text.trim()) return false;
  return OPTION_REF_PATTERNS.some((re) => re.test(text));
}

/** 展示副本对应的原题（没有副本链时就是它自己） */
export function originOfQuestion(q: QuizQuestion): QuizQuestion {
  return q._origin ?? q;
}

/**
 * 生成一道题的「选项打乱」展示副本。
 * - 少于 2 个选项：原样返回（返回同一对象）。
 * - 解析里用字母/位次指代选项（存量题）：原样返回（返回同一对象），否则解析会指错位。
 * - 随机源抽出来的排列正好等于原顺序时，强制交换最后两项——否则用户会觉得开关没生效。
 * - 选项文本的前缀序号会被去掉：重排后字母按新位置重发，不能出现 B 排在第一位还写着「A.」。
 * - 原题对象不被修改。
 */
export function shuffleQuestionOptions(q: QuizQuestion, rand: () => number = Math.random): QuizQuestion {
  const n = q.options?.length ?? 0;
  if (n < 2) return q;
  if (explainReferencesOptions(q.explain)) return q;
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
