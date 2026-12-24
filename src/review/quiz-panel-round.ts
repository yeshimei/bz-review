/**
 * 做题练习本轮选题（纯函数，不碰路径解析 / 模型会话，便于单测）。
 *
 * - batch > 0：按笔记 round-robin 交错轮流抽题，截到 batch 道；
 * - batch === -1：随机抽一半（洗牌后取向上取整的半数）；
 * - batch ≤ 0：不限，全部带上，结果保相对次序。
 */
import type { QuizQuestion } from './quiz-core/manager';

/** 复习会话显示题量（设置项 quizReviewScope）：'all' = 全部，'half' = 一半 */
export type QuizReviewScope = 'half' | 'all';

/** 设置口径 → pickRoundQuestions 的 batch 取值：half = 洗牌取一半，all = 不限全部 */
export function reviewBatchForScope(scope: QuizReviewScope): number {
  return scope === 'half' ? -1 : 0;
}

/** 打乱题序（Fisher-Yates，返回新数组）：关 → 保持原顺序；开 → 洗牌顺序。
 *  做题冲刺与做题练习共用「打乱出题顺序」语义（review 第 1 条）。 */
export function shuffleQuestionOrder<T>(list: readonly T[], on: boolean, rand: () => number = Math.random): T[] {
  const arr = Array.from(list);
  if (!on) return arr;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function pickRoundQuestions(
  all: QuizQuestion[],
  batch: number,
  rand: () => number = Math.random,
): QuizQuestion[] {
  if (batch === -1) {
    const shuffled = shuffleQuestionOrder(all, true, rand);
    const k = shuffled.length ? Math.max(1, Math.ceil(shuffled.length / 2)) : 0;
    return shuffled.slice(0, k);
  }
  const pools = new Map<string, QuizQuestion[]>();
  for (const q of all) {
    const key = q.notePath || '';
    const pool = pools.get(key);
    if (pool) pool.push(q);
    else pools.set(key, [q]);
  }
  const out: QuizQuestion[] = [];
  const capped = batch > 0;
  while (pools.size) {
    let took = false;
    for (const [key, pool] of pools) {
      const q = pool.shift();
      if (!q) {
        pools.delete(key);
        continue;
      }
      took = true;
      out.push(q);
      if (capped && out.length >= batch) return out;
    }
    if (!took) break;
  }
  return out;
}
