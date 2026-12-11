/**
 * 做题判分纯逻辑（review/quiz-core/grading.ts）。
 *
 * 单选与多选共用同一套判定：选中集合与正确答案集合**完全一致**才算对——
 * 少选、漏选、多选错都算错。各复习路径（做题练习 / SRS 复习 / 做题冲刺）只调这里，
 * 不在各自页面里再写一份集合比对，避免两条口径分叉。
 */

/** 选中集合与正确答案集合是否完全一致（去重、排序后逐项比对） */
export function gradeQuizPick(picked: readonly number[], correct: readonly number[]): boolean {
  const got = Array.from(new Set(picked)).sort((a, b) => a - b);
  const want = Array.from(correct).sort((a, b) => a - b);
  return got.length === want.length && got.every((v, i) => v === want[i]);
}
