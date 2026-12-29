/* ============================================================
 * bz · 卡片的「来源」与「回到原文」（review/card-origin.ts）
 *
 * 2026-12-13 用户采纳 QQ 群反馈：卡片要能带一条来源，并一键跳回原文。
 * 来源只有两种存法，老数据一个字都不用迁：
 *   · backlink：完整 URI。书内划线是 obsidian://bz-reader…，笔记/文件是
 *     obsidian://open?path=…，第三方与手动卡可以直接是 http(s) 链接；
 *   · sourceNote：笔记选段额外记路径与字符范围，跳过去还能把那段重新选上。
 *
 * 本文件前半段是纯函数（单测直跑），后半段 openCardOrigin 才碰 App。
 * ============================================================ */
import type { App } from 'obsidian';
import { openExternalUrl } from '../core/utils';
import { readerJumpUrl } from '../core/reader-link';
import { t } from '../i18n/strings';
import { displayBookTitle } from './manual-card';
import { pathOfObsidianOpen } from './note-source';
import { backlinkOfCard, type JumpCardLike } from './reader-jump';

export interface OriginCardLike extends JumpCardLike {
  bookTitle?: string;
  sourceLabel?: string;
}

export type OriginKind = 'reader' | 'url' | 'file';

export interface CardOriginView {
  /** 界面上显示的一行字：书名 · 章节 / 文件名.pdf · 第 7 页 / 站点名 */
  label: string;
  /** 真正要打开的 URI；没有来源时为空 */
  href: string;
  kind: OriginKind;
}

function textOf(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** 路径末段；PDF 的页码从 URI 的 #page= / &page= 里读 */
export function baseNameOf(path: string): string {
  return textOf(path).split('/').pop() || textOf(path);
}

/** 界面上的文件名：笔记去掉 .md，PDF 保留扩展名 */
export function displayNameOf(path: string): string {
  const name = baseNameOf(path);
  return /\.pdf$/i.test(name) ? name : name.replace(/\.md$/i, '');
}

export function pdfPageOf(uri: string): number | null {
  const m = /[#&?]page=(\d+)/i.exec(String(uri ?? ''));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 原始串里 # 之后的片段。
 *
 * 不能直接用 `URL.hash`：`new URL('…?path=x#注意力残留')` 会把中文和空格
 * 百分号编码，`#%E6%B3%A8…` 交给 openLinkText 按标题查找必然落空（真机
 * 2026-12-13 复现：编码链接停在第 0 行、原文标题跳到第 22 行）。从原始
 * 串截取能保住用户写的原文；只有已经编码过的旧链接才解码一次。
 */
function rawHashOf(uri: string): string {
  const at = uri.indexOf('#');
  if (at < 0) return '';
  const hash = uri.slice(at);
  try {
    /* 解不开（标题里带裸 % 之类）就原样保留，宁可跳不过也别抛 */
    return '#' + decodeURIComponent(hash.slice(1));
  } catch {
    return hash;
  }
}

/** obsidian://open 的 path/file 参数 → openLinkText 能吃的链接（带上 #page / #heading） */
export function openLinkOf(uri: string): { path: string; link: string } | null {
  const raw = textOf(uri);
  if (!raw.startsWith('obsidian://open')) return null;
  const path = pathOfObsidianOpen(raw);
  if (!path) return null;
  return { path, link: path + rawHashOf(raw) };
}

/** 给人看的 URI 名：外链取站点，obsidian:// 取文件名（PDF 带页码） */
export function labelOfUri(uri: string): string {
  try {
    const u = new URL(uri);
    if (u.protocol === 'obsidian:') {
      const name = displayNameOf(pathOfObsidianOpen(uri) || '');
      const page = pdfPageOf(uri);
      return name ? (page ? t('origin.pdfPage', { name, n: page }) : name) : '';
    }
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/**
 * 这张卡的来源视图；没有来源返回 null（手动卡、老的无出处卡）。
 *
 * 标签优先级：卡上存的 sourceLabel（粘贴链接时人给的名字）→ 书名·章节 →
 * sourceNote 的路径 → URI 本身。这样 Reader 卡、笔记卡、PDF、外链都有一行可读的字。
 */
export function originOfCard(card: OriginCardLike | null | undefined): CardOriginView | null {
  if (!card) return null;
  const href = textOf(card.backlink)
    || textOf(backlinkOfCard(card, readerJumpUrl))
    || '';
  const stored = textOf(card.sourceLabel);
  const notePath = textOf(card.sourceNote?.path);
  if (!href && !stored && !notePath) return null;

  const book = displayBookTitle(card);
  const chapter = textOf(card.chapterTitle);
  let label = stored;
  if (!label && book) label = chapter ? `${book} · ${chapter}` : book;
  if (!label && notePath) {
    const page = pdfPageOf(href) ?? pdfPageOf(notePath);
    const name = displayNameOf(notePath);
    label = page ? t('origin.pdfPage', { name, n: page }) : name;
  }
  if (!label && href) {
    if (/^https?:/i.test(href)) label = labelOfUri(href);
    else if (href.startsWith('obsidian://open')) {
      const parsed = openLinkOf(href);
      if (parsed) {
        const page = pdfPageOf(href);
        const name = displayNameOf(parsed.path);
        label = page ? t('origin.pdfPage', { name, n: page }) : name;
      } else label = t('origin.file');
    } else if (href.startsWith('obsidian://bz-reader')) label = t('origin.reader');
  }
  /* 只有字没有链接的「来源」点不动，也不该占一行入口 */
  if (!label || !href) return null;

  const kind: OriginKind = /^https?:/i.test(href)
    ? 'url'
    : href.startsWith('obsidian://bz-reader') ? 'reader' : 'file';
  return { label, href, kind };
}

interface MarkdownEditorLike {
  offsetToPos(offset: number): unknown;
  setSelection(from: unknown, to: unknown): void;
  scrollIntoView(range: { from: unknown; to: unknown }, center?: boolean): void;
}

/** 笔记选段：打开后把当时的范围重新选上；编辑器没就绪就重试几拍，用户切走就放弃 */
function selectNoteRange(app: App, card: OriginCardLike, tries = 6): void {
  const src = card.sourceNote;
  if (!src) return;
  try {
    const activePath = app.workspace.getActiveFile()?.path ?? '';
    /* 目标文件还没切过来就再等一拍；最多六拍（约 360ms），用户真切走也不会一直被追 */
    if (activePath !== src.path) {
      if (tries > 0) window.setTimeout(() => selectNoteRange(app, card, tries - 1), 60);
      return;
    }
    /* 社区预审 1.4.0：activeLeaf 已弃用，改取最近激活的 leaf（旧版没有该方法就放弃选段） */
    const view = app.workspace.getMostRecentLeaf?.()?.view as unknown as { editor?: MarkdownEditorLike } | null | undefined;
    const editor = view?.editor;
    if (!editor || typeof editor.offsetToPos !== 'function') {
      if (tries > 0) window.setTimeout(() => selectNoteRange(app, card, tries - 1), 60);
      return;
    }
    const from = editor.offsetToPos(Math.max(0, Number(src.from) || 0));
    const to = editor.offsetToPos(Math.max(0, Number(src.to) || 0));
    editor.setSelection(from, to);
    editor.scrollIntoView({ from, to }, true);
  } catch {
    /* 选区还原失败不影响「文件已经打开」这件事 */
  }
}

/**
 * 打开这张卡的来源。
 *
 * 书内划线走 bz-reader 协议（core.openExternalUrl 有 electron / window.open 兜底）；
 * 笔记与文件走 workspace.openLinkText，PDF 的 #page= 原样带上；
 * 外链走 app.openUrl。没有来源时什么都不做，返回 false 让调用方决定提示。
 */
export async function openCardOrigin(app: App, card: OriginCardLike | null | undefined): Promise<boolean> {
  const view = originOfCard(card);
  if (!view || !view.href) return false;
  if (view.kind === 'reader' || view.kind === 'url') {
    openExternalUrl(app, view.href);
    return true;
  }
  const parsed = openLinkOf(view.href);
  if (!parsed) {
    openExternalUrl(app, view.href);
    return true;
  }
  try {
    await app.workspace.openLinkText(parsed.link, '', false);
  } catch {
    openExternalUrl(app, view.href);
    return true;
  }
  /* 同一篇笔记才还原选区；换成别的文件时 old sourceNote 已经不该再用 */
  if (card?.sourceNote && parsed.path === textOf(card.sourceNote.path)) {
    selectNoteRange(app, card);
  }
  return true;
}
