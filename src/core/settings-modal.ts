/**
 * 设置分组卡片：schema 内用「分组卡片」（原生图标+组名+项数徽标头 + 设置项体）组织设置项。
 * 项数徽标由 refreshSettingsGroupCounts 回填（隐藏项不计）。
 */
import { setIcon } from 'obsidian';
import { t } from '../i18n/strings';

export function createSettingsGroup(container: HTMLElement, opts: { icon: string; name: string }): HTMLElement {
  const group = createDiv();
  group.className = 'bzrv-settings-group';
  const head = createDiv();
  head.className = 'bzrv-settings-group-head';
  const icon = createSpan();
  icon.className = 'bzrv-settings-group-icon';
  setIcon(icon, opts.icon);
  const name = createSpan();
  name.className = 'bzrv-settings-group-name';
  name.textContent = opts.name;
  const count = createSpan();
  count.className = 'bzrv-settings-group-count';
  count.textContent = t('settings.fold.items', { n: 0 });
  head.append(icon, name, count);
  const body = createDiv();
  body.className = 'bzrv-settings-group-body';
  group.append(head, body);
  container.appendChild(group);
  return body;
}

/** 设置项是否不可见：自身或任一祖先挂 bzrv-setting-hidden / 内联 display none（review 做题家容器、番茄钟自定义行等动态隐藏场景）。 */
function isItemHidden(el: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    if (cur.classList.contains('bzrv-setting-hidden')) return true;
    if (cur.style.display === 'none') return true;
    cur = cur.parentElement;
  }
  return false;
}

/** 回填分组卡片项数徽标（实际可见设置项数；隐藏项与纯操作行不计）。幂等；导出供域内动态显隐后刷新。
 *  纯操作行（如「添加监听文件夹」按钮行）复用 .setting-item 布局但非设置项，约定挂 bz-setting-action-row 豁免。
 *  计数为 0 的组（纯自定义内容组，如 smartcat 皮肤网格）隐藏徽标，避免出现「0 项」。 */
export function refreshSettingsGroupCounts(content: HTMLElement): void {
  content.querySelectorAll('.bzrv-settings-group').forEach((g) => {
    const body = g.querySelector('.bzrv-settings-group-body');
    const countEl = g.querySelector<HTMLElement>('.bzrv-settings-group-count');
    if (!body || !countEl) return;
    const n = [...body.querySelectorAll('.setting-item')].filter((el) => {
      const h = el as HTMLElement;
      return !h.classList.contains('bz-setting-action-row') && !isItemHidden(h);
    }).length;
    countEl.textContent = t('settings.fold.items', { n });
    // 功能性显隐（铁律 8 允许）：0 项组隐藏徽标
    countEl.style.display = n > 0 ? '' : 'none';
  });
}

/* 移动端两行式标注移到 core/settings-split.ts（纯 DOM、可单测），此处再导出保旧 import 路径。
   调用点不变：域设置弹窗 build 后（本模块）、主设置页 display 末尾、动态重渲染处按需调用。 */
export { markSettingSplitRows } from './settings-split';

