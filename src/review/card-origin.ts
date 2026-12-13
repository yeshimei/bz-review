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

/** obsidian://open 的 path/file 参数 → openLinkText 能吃的链接（带上 #page / #heading） */
export function openLinkOf(uri: string): { path: string; link: string } | null {
  const raw = textOf(uri);
  if (!raw.startsWith('obsidian://open')) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const path = url.searchParams.get('path') || url.searchParams.get('file') || '';
  if (!path.trim()) return null;
  return { path, link: path + (url.hash || '') };
}

function urlLabel(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./i, '');
  } catch {
    return uri;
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
    if (/^https?:/i.test(href)) label = urlLabel(href);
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

/* 只有纯标签场景（列表、复习卡）用这一条，免得每处都判空 */
export function originLabelOf(card: OriginCardLike | null | undefined): string {
  return originOfCard(card)?.label ?? '';
}

interface MarkdownEditorLike {
  offsetToPos(offset: number): unknown;
  setSelection(from: unknown, to: unknown): void;
  scrollIntoView(range: { from: unknown; to: unknown }, center?: boolean): void;
}

/** 笔记选段：打开后把当时的范围重新选上；编辑器没就绪就只打开文件 */
function selectNoteRange(app: App, card: OriginCardLike): void {
  const src = card.sourceNote;
  if (!src) return;
  try {
    const leaf = app.workspace.activeLeaf as unknown as { view?: { editor?: MarkdownEditorLike } } | null;
    const editor = leaf?.view?.editor;
    if (!editor || typeof editor.offsetToPos !== 'function') return;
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
