/* ============================================================
 * bz Review · 公告弹窗（src/review/ui/announcement-dialog.ts）
 *
 * 与更新日志同一份在线数据（bzr-data 的 `announcement` 字段）。
 * 一条公告按 id 只弹一次，过截止日不弹；内容块支持文字 / 图片 /
 * 带链接的文字 / 视频。远端不可信：解析层已卡协议与长度，这里只画。
 *
 * 授权服务下发的定向公告复用这扇窗：severity 决定强调色，
 * dismissible=false 且带动作按钮时锁死（只能点动作收场）。
 * ============================================================ */
import { uiModal } from '../../core/ui/modal';
import { openExternalUrl } from './links-bridge';
import { copyReviewGroupId } from './group-bridge';
import { t, locale } from '../../i18n';
import type { BzrAnnouncement, BzrAnnouncementBlock, BzrL10n } from './bzr-data';

/** 授权服务公告里的 QQ 群动作：`qq-group:<群号>` → 复制群号，不打开浏览器 */
const QQ_GROUP_ACTION = 'qq-group:';

const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5v11l9-5.5-9-5.5z" fill="currentColor"/></svg>';
const DIRECT_VIDEO_RE = /\.(mp4|webm|ogv|ogg|mov)(\?.*)?$/i;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

function pick(text: BzrL10n): string {
  return locale() === 'zh' ? text.zh : text.en;
}

function blockHtml(block: BzrAnnouncementBlock): string {
  if (block.type === 'text') {
    return `<p class="bzrv-ann-p">${esc(pick(block.text))}</p>`;
  }
  if (block.type === 'image') {
    return `<figure class="bzrv-ann-fig"><img src="${esc(block.src)}" alt="${esc(t('announce.image'))}" loading="lazy" referrerpolicy="no-referrer"></figure>`;
  }
  if (block.type === 'link') {
    const arrow = block.href.startsWith(QQ_GROUP_ACTION)
      ? ''
      : '<span class="bzrv-ann-link-arrow">↗</span>';
    return `<button class="bzrv-ann-link" type="button" data-role="anopen" data-href="${esc(block.href)}">` +
      `<span class="bzrv-ann-link-text">${esc(pick(block.text))}</span>` +
      arrow + '</button>';
  }
  if (DIRECT_VIDEO_RE.test(block.href)) {
    return `<video class="bzrv-ann-video" src="${esc(block.href)}" controls preload="metadata"></video>`;
  }
  return `<button class="bzrv-ann-video-card" type="button" data-role="anopen" data-href="${esc(block.href)}">` +
    `<span class="bzrv-ann-play">${PLAY_SVG}</span>` +
    `<span class="bzrv-ann-video-text">${esc(t('announce.video'))}</span></button>`;
}

/** 公告级别 → 弹窗强调色（CSS 类 `bzrv-ann-sev-<级别>`）；内置公告缺省 info。 */
export interface AnnouncementChrome {
  /** 是否允许主动关闭（× / 底部按钮 / 遮罩 / ESC） */
  closable: boolean;
  severity: 'info' | 'warning' | 'error';
}

/**
 * 由公告数据算弹窗行为：
 *   - dismissible=false 且带动作按钮（链接 / 视频卡片）→ 锁死，只能点动作收场；
 *   - dismissible=false 但没有动作按钮 → 仍留关闭出口，避免把弹窗卡死；
 *   - 直接内嵌播放的视频（.mp4 等）不算动作按钮。
 */
export function announcementChrome(
  a: Pick<BzrAnnouncement, 'blocks' | 'dismissible' | 'severity'>,
): AnnouncementChrome {
  const severity = a.severity === 'warning' || a.severity === 'error' ? a.severity : 'info';
  const hasAction = (a.blocks || []).some(
    (b) => b.type === 'link' || (b.type === 'video' && !DIRECT_VIDEO_RE.test(b.href)),
  );
  const dismissible = a.dismissible !== false;
  return { closable: dismissible || !hasAction, severity };
}

/** 打开公告；调用方负责「是否已看过 / 是否过期」的判断 */
export function openAnnouncementDialog(a: BzrAnnouncement): void {
  const chrome = announcementChrome(a);
  const blocks = a.blocks.map(blockHtml).join('');
  const title = a.title ? pick(a.title) : t('announce.title');
  const summary = a.summary ? `<p class="bzrv-ann-summary">${esc(pick(a.summary))}</p>` : '';
  const modal = uiModal({
    title,
    head: false,
    className: `bzrv-ann-dialog bzrv-ann-sev-${chrome.severity}`,
    closable: chrome.closable,
    content:
      '<div class="bzrv-ann">' +
      '<div class="bzrv-ann-head">' +
      '<div class="bzrv-ann-brand"><span class="bzrv-ann-seal">BZ</span>' +
      `<span class="bzrv-ann-kicker">BZ REVIEW · ${esc(t('announce.title'))}</span></div>` +
      (chrome.closable
        ? `<button class="bzrv-ann-x" type="button" data-role="anclose"><span class="bzrv-sr-only">${esc(t('announce.close'))}</span>×</button>`
        : '') +
      '</div>' +
      '<div class="bzrv-ann-scroll">' +
      `<h1 class="bzrv-ann-title">${esc(title)}</h1>${summary}` +
      `<div class="bzrv-ann-body">${blocks}</div>` +
      '</div>' +
      (chrome.closable
        ? `<div class="bzrv-ann-foot">` +
          `<button class="bzrv-btn bzrv-btn--primary bzrv-ann-close" type="button" data-role="anclose">${esc(t('announce.close'))}</button></div>`
        : '') +
      '</div>',
  });
  modal.mask.classList.add('bzrv-ann-mask');
  modal.popup.querySelectorAll<HTMLImageElement>('.bzrv-ann-fig img').forEach((img) => {
    img.addEventListener('error', () => img.closest('.bzrv-ann-fig')?.remove());
  });
  modal.popup.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest) return;
    if (target.closest('[data-role="anclose"]')) {
      modal.close();
      return;
    }
    const open = target.closest<HTMLElement>('[data-role="anopen"]');
    if (open) {
      const href = open.dataset.href || '';
      if (!href) return;
      if (href.startsWith(QQ_GROUP_ACTION)) {
        void copyReviewGroupId();
        if (!chrome.closable) modal.close();
        return;
      }
      openExternalUrl(href);
      if (!chrome.closable) modal.close();
    }
  });
}
