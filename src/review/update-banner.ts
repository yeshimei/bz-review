/* ============================================================
 * Review · 更新提示条（review/update-banner.ts）
 *
 * 2026-12-30 作者定稿：不再用全屏遮罩弹窗，改成面板头栏下面一条细提示，
 * 与 bz Reader / bz Bill 同一套口径：
 *   · 遮罩会把正在复习的人按停，更新本来就不该按停用户；
 *   · 旧弹窗只有一个出口「忽略此版本」，连插件名都没有，还挂着 bz Reader 的
 *     「书架」文案，用户根本认不出是谁在提醒；
 *   · 三颗按钮：去市场下载 / 去 GitHub 下载 / 忽略这一版。
 *
 * 出现条件只有一条：线上比本机新，且这一版还没被「忽略」过。
 * 判重记录在 `bz-review:update-check:v1` 的 notified 里（只有点「忽略这一版」
 * 才写；打开界面不算），忽略 1.4.0 之后 1.4.1 发布仍会出现。
 *
 * 只提醒、不自更新、不碰插件目录：前两颗按钮把人送到社区市场 / Release 页。
 * ============================================================ */
import type { App } from 'obsidian';
import { t } from '../i18n/strings';
import { openPluginMarket } from '../core/plugin-market';
import { openExternalUrl, REVIEW_REPO_URL } from './ui/links-bridge';
import { hasUpdate, readUpdateState, writeUpdateState, type UpdateState } from '../data/plugin-update';
import { currentPluginVersion } from '../data/entitlement';

/** 市场搜索词：与设置页「去市场安装」一件东西一个名字 */
export const MARKET_QUERY = 'bz Review';

/** 「去 GitHub 下载」落在最新 Release 页 */
export const UPDATE_RELEASES_URL = `${REVIEW_REPO_URL}/releases/latest`;

/**
 * 这一版该不该提示：本机版本非空、线上比本机新、这一版还没被忽略。
 */
export function shouldShowUpdateBanner(current: string, state: UpdateState): boolean {
  const latest = state.latest.trim();
  if (!latest) return false;
  return hasUpdate(current, latest) && state.notified !== latest;
}

/** 按当前本地状态算一次：没有可提示的更新时返回 null（不在这里发请求） */
export function liveUpdateBanner(current = currentPluginVersion()): { latest: string } | null {
  const state = readUpdateState();
  if (!shouldShowUpdateBanner(current, state)) return null;
  return { latest: state.latest.trim() };
}

/**
 * 「忽略这一版」：把这一版记进 notified。
 *
 * 只改 notified，checkedAt / latest 原样留着——它们还被试用码判定用着，
 * 顺手清掉会让已激活的试用码在下次联网前变成「需要联网确认」。
 */
export function dismissUpdate(latest: string): void {
  const v = String(latest || '').trim();
  if (!v) return;
  const state = readUpdateState();
  writeUpdateState({ checkedAt: state.checkedAt, notified: v, latest: state.latest || v });
}

/**
 * 把提示条插到头行下面（没有头行就插在视图最上面）。
 *
 * 队列视图与内置页每次重绘都会换掉整段 DOM，所以在每次 setMarkup 之后调一次；
 * 后台版本检查晚于首屏返回时，由 UIManager#refreshUpdateBar 补插一条。
 * 已经有条 / 没有可提示的更新时什么都不做，返回是否真的插上了。
 */
export function mountUpdateBar(container: HTMLElement, app: App | undefined): boolean {
  if (container.querySelector('.bzrv-updbar')) return false;
  const live = liveUpdateBanner();
  if (!live) return false;

  const view = container.querySelector<HTMLElement>('.bzrv-q-view') ?? container;
  const head = view.querySelector<HTMLElement>('.bzrv-panel-head');

  const bar = createDiv({ cls: 'bzrv-updbar' });

  const txt = createSpan({ cls: 'bzrv-updbar-txt' });
  const title = createEl('b', { cls: 'bzrv-updbar-title' });
  title.textContent = t('update.banner', { latest: live.latest });
  const now = createSpan({ cls: 'bzrv-updbar-now' });
  now.textContent = t('update.current', { now: currentPluginVersion() });
  txt.append(title, now);

  const acts = createSpan({ cls: 'bzrv-updbar-acts' });
  const mkBtn = (label: string, extra: string, onClick: () => void): HTMLButtonElement => {
    const b = createEl('button', { cls: extra ? `bzrv-updbar-btn ${extra}` : 'bzrv-updbar-btn' });
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };
  acts.append(
    mkBtn(t('update.market'), 'bzrv-updbar-btn--pri', () => openPluginMarket(app, MARKET_QUERY)),
    mkBtn(t('update.github'), '', () => openExternalUrl(UPDATE_RELEASES_URL)),
    mkBtn(t('update.ignore'), 'bzrv-updbar-ignore', () => {
      dismissUpdate(live.latest);
      bar.remove();
    }),
  );

  bar.append(txt, acts);
  if (head && head.parentElement === view) view.insertBefore(bar, head.nextSibling);
  else view.prepend(bar);
  return true;
}