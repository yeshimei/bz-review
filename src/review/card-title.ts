/* ============================================================
 * bz · 卡片的列表短标题（review/card-title.ts）
 *
 * 同章十几张卡原来都写「围城 · 第一章」，用户在复习列表里分不清谁是谁。
 * 这里按制卡方式给每张卡取一句短标题——纯函数、不碰 obsidian，可被单测钉住。
 * 规则和字段语义见 ReviewCard.displayTitle 的注释（review/data.ts）。
 * ============================================================ */
import type { ReviewCard } from './data';

/** 列表标题的截断长度（2026-11-20 放宽）：标题给两行，40 字仍能认出是哪张卡 */
const CARD_TITLE_MAX = 40;

/** 把一行文本收成短标题：压空白、截断、补省略号 */
function shortTitle(s: string): string {
  const clean = String(s ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > CARD_TITLE_MAX ? `${clean.slice(0, CARD_TITLE_MAX)}…` : clean;
}

/** 从库内路径取文件名（去扩展名、把连字符/下划线换成空格），用于媒体/遮挡卡兜底 */
function fileNameOf(path: string): string {
  const base = String(path ?? '').split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return stem.replace(/[-_]+/g, ' ').trim();
}

/** 句子收尾标点：取首句时在这些位置切断 */
const SENTENCE_END = /[。！？!?；;]/;

/** 取原文第一行正文（跳过标题行与列表符号） */
function firstBodyLine(text: string): string {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || /^#{1,6}\s/.test(t)) continue;
    return t.replace(/^>\s*/, '').replace(/^[-*+]\s+/, '').replace(/^\d+[.)、]\s*/, '').trim();
  }
  return String(text ?? '').replace(/^#{1,6}\s*/gm, '').trim();
}

/**
 * 标题自动生成时优先取原文首句的关键词（2026-12-12 清单第 8 行）：
 * 去掉引用 / 列表 / 标题符号与首尾引号，取第一个句子做短标题；
 * 句子里没有标点就退化为整句截断。
 */
function textKeywordTitle(text: string): string {
  const line = firstBodyLine(text);
  if (!line) return '';
  const first = (line.split(SENTENCE_END)[0] ?? '').trim();
  const clean = (first || line).replace(/^[>"'“‘「『\s]+|[<"'”’」』\s]+$/g, '');
  return shortTitle(clean);
}

/**
 * 卡片在复习列表里显示的那行字（2026-11-20，2026-12-12 调整优先级）。
 *
 * 显式标题（用户在菜单里生成/手改并保存的 `displayTitle`）优先：手改过的标题
 * 不能被内容派生结果冲掉。没有显式标题时按卡面内容派生：
 *
 *   · 抽认卡 → 问句（qa.q 就是身份，不依赖 mode 是否盖章——md 导入的问答卡没 mode）；
 *   · 做题卡 → displayTitle（题目在独立题库、卡上拿不到，生成后回填第一题题干）；
 *   · 挖空卡 → 挖空句，把 {{n}} 换成 ___；
 *   · 媒体 / 遮挡卡 → 正面提示，再退回图片/音频文件名；
 *   · 全文回忆 → 划线全文截断；老卡/其它 → 书名·章节，最后才用全文截断。
 */
export function cardTitleOf(card: ReviewCard): string {
  /* 显式标题优先：手改/生成后固定，后续派生不再覆盖 */
  const explicit = shortTitle(card?.displayTitle ?? '');
  if (explicit) return explicit;

  const mode = card?.mode;
  const q = card.qa?.q ?? '';
  if (q.trim()) return shortTitle(q);
  /* 抽认卡问句可选（2026-12-13）：没写问句时列表用正文首句，不能落回占位书名
     「手动创建」，也不能显示成空标题。 */
  if (mode === 'flashcard') {
    const fromText = textKeywordTitle(card?.text ?? '');
    if (fromText) return fromText;
  }
  /* 挖空卡：直接读卡上的挖空句，把 {{n}} 换成 ___ 当标题。
     老卡的 displayTitle 是 2026-12-04 之前写的（空位被整个删掉，列表里只剩
     顿号，体检 P3），内容就在卡上，不必等重新生成——每次加载现算一遍。 */
  const clozeText = String(card?.cloze?.text ?? '');
  if (mode === 'cloze' && clozeText.trim()) {
    return shortTitle(clozeText.replace(/\{\{\d+\}\}/g, '___'));
  }
  /* 媒体 / 图片遮挡卡没有正文：先取正面提示，再退回图片/音频文件名 */
  const hint = String(card?.frontHint ?? '').trim();
  if (hint) return shortTitle(hint);
  const mediaName =
    fileNameOf(card?.media?.images?.[0] ?? '') ||
    fileNameOf(card?.media?.audio ?? '') ||
    fileNameOf(card?.occlusion?.image ?? '');
  if (mediaName) return shortTitle(mediaName);
  const book = String(card?.bookTitle ?? '').trim();
  const chapter = String(card?.chapterTitle ?? '').trim();
  const source = book && chapter ? `${book} · ${chapter}` : book;
  if (source && mode !== 'plain') return shortTitle(source);
  return textKeywordTitle(card?.text ?? '') || '划线卡';
}
