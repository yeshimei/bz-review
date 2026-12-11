/**
 * 做题练习独立面板 · 数据层（issue 362）
 *
 * 范围解析与选题口径：
 * - 全部 = 整库 md（环境目录子树剪枝，同 core/path-picker 选择器口径 isExcludedPath）；
 * - 按文件夹 = 目录递归展开（'' = 库根目录 → 全部）；
 * - 单篇 = 精确路径。
 * - 本轮题量 = 按笔记 round-robin 交错抽取后截断（batch ≤ 0 = 不限）——短批量不集中在
 *   个别笔记，逐篇都能刷到。
 *
 * 只消费题库数据结构（QuizManager.loadQuiz 的 {notes} 形状），不触引擎会话状态；
 * 出题生成经 quizUI.ensureQuestions（引擎既有批量链路，面板侧按批循环），见 quiz-panel.ts。
 */
import type { App } from 'obsidian';
import { isExcludedPath } from '../core/path-picker';
import type { QuizQuestion } from './quiz-core/manager';
import { pickRoundQuestions, reviewBatchForScope } from './quiz-panel-round';

export { pickRoundQuestions, reviewBatchForScope };
export type { QuizReviewScope } from './quiz-panel-round';

/** 整库笔记清单（md；环境目录子树剪枝；路径升序稳定输出） */
export function listVaultNotes(app: App): string[] {
  const vault: unknown = app?.vault;
  const files: Array<{ path?: string }> =
    vault && typeof vault === 'object' && 'getMarkdownFiles' in vault
      ? (vault as { getMarkdownFiles?: () => Array<{ path?: string }> }).getMarkdownFiles?.() || []
      : [];
  const out: string[] = [];
  for (const f of files) {
    const p = String(f?.path || '');
    if (!p.endsWith('.md') || isExcludedPath(p)) continue;
    out.push(p);
  }
  return out.sort();
}

/** 目录清单递归展开为笔记路径（'' = 库根目录 → 全部；去重升序） */
export function notesInFolders(app: App, folders: string[]): string[] {
  const all = listVaultNotes(app);
  if (folders.includes('')) return all;
  const picked = new Set<string>();
  for (const p of all) {
    for (const dir of folders) {
      if (p.startsWith(dir + '/')) {
        picked.add(p);
        break;
      }
    }
  }
  return [...picked].sort();
}

/** 按范围解析笔记路径清单（scope = all 整库 / folder 目录展开 / note 单篇）。
 *  单篇校验存在性（审查修复）：手输路径不存在（被移动/改名/拼错）→ 返回空清单，
 *  由面板给人话提示，不再拿幽灵路径去出题误导。
 *  F12：TFolder（文件夹）同样命中 getAbstractFileByPath——仅放行 md 文件对象，
 *  防手输文件夹路径把 ensureQuestions 的 vault.read 打爆成 unhandled rejection。 */
export function resolveScopeNotes(
  app: App,
  scope: 'all' | 'folder' | 'note',
  folders: string[],
  notePath: string
): string[] {
  if (scope === 'folder') return notesInFolders(app, folders);
  if (scope === 'note') {
    const hit = notePath ? app?.vault?.getAbstractFileByPath?.(notePath) : null;
    return hit && (hit as { extension?: string }).extension === 'md' ? [notePath] : [];
  }
  return listVaultNotes(app);
}

/**
 * 读取范围内现有题目（只读题库，不触生成；带 notePath 供会话答对出库定位）。
 * 审查修复：题库整本由调用方循环外 loadQuiz 一次传入（原先逐篇 getQuestionsForNote
 * 是 O(N) 次读文件——「全部」范围整库逐篇读盘）。bank = QuizManager.loadQuiz 返回结构。
 */
export async function collectQuestionsForNotes(
  bank: { notes?: Record<string, QuizQuestion[]> | undefined } | null,
  paths: string[]
): Promise<QuizQuestion[]> {
  const notes = bank?.notes || {};
  const out: QuizQuestion[] = [];
  for (const p of paths) {
    const qs = notes[p];
    if (!qs || !qs.length) continue;
    for (const q of qs) out.push({ ...q, notePath: p });
  }
  return out;
}

