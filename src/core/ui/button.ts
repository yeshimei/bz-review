/* ============================================================
 * bz 组件库 · 按钮族（src/core/ui/button.ts）
 * uiBtn / uiIconBtn / uiBtnRow / uiDialogActions（弹窗底部主/次对）
 * ============================================================ */
import type { BzButtonOpts, BzIconBtnOpts } from './types';
import { uiIcon } from './icon';
import { withSrText } from './sr-text';
import { t } from '../../i18n/strings';

/** 通用按钮（.bzrv-btn），样式库规格由 components.css 提供 */
export function uiBtn(opts: BzButtonOpts): HTMLButtonElement {
  const b = createEl('button');
  b.type = 'button';
  const cls = ['bzrv-btn'];
  if (opts.tone && opts.tone !== 'default') cls.push(`bzrv-btn--${opts.tone}`);
  if (opts.size && opts.size !== 'md') cls.push(`bzrv-btn--${opts.size}`);
  if (opts.chip) cls.push('bzrv-btn--chip');
  if (opts.on) cls.push('is-on');
  if (opts.className) cls.push(opts.className);
  b.className = cls.join(' ');
  withSrText(b, opts.title);
  if (opts.disabled) b.disabled = true;
  if (opts.icon) {
    if (opts.chip) {
      // 图标圆底档：图标包进 .bzrv-btn-chip 小圆底（issue 200 F 款入库）
      const chip = createSpan();
      chip.className = 'bzrv-btn-chip';
      chip.appendChild(uiIcon(opts.icon));
      b.appendChild(chip);
    } else {
      b.appendChild(uiIcon(opts.icon));
    }
  }
  if (opts.label) {
    const span = createSpan();
    span.textContent = opts.label;
    b.appendChild(span);
  }
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  return b;
}

/** 图标按钮（.bzrv-icon-btn，无文字小按钮） */
export function uiIconBtn(opts: BzIconBtnOpts): HTMLButtonElement {
  const b = createEl('button');
  b.type = 'button';
  const cls = ['bzrv-icon-btn'];
  if (opts.on) cls.push('bzrv-icon-btn--on');
  if (opts.lg) cls.push('bzrv-icon-btn--lg');
  if (opts.xs) cls.push('bzrv-icon-btn--xs');
  if (opts.close) cls.push('bzrv-icon-btn--close');
  if (opts.className) cls.push(opts.className);
  b.className = cls.join(' ');
  withSrText(b, opts.title);
  if (opts.disabled) b.disabled = true;
  if (opts.danger) b.setAttribute('data-danger', '');
  b.appendChild(uiIcon(opts.icon));
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  return b;
}

/** 按钮行容器（.bzrv-btn-row，右对齐） */
export function uiBtnRow(buttons: HTMLElement[], opts?: { center?: boolean; grow?: boolean }): HTMLDivElement {
  const row = createDiv();
  const cls = ['bzrv-btn-row'];
  if (opts?.center) cls.push('bzrv-btn-row--center');
  if (opts?.grow) cls.push('bzrv-btn-row--grow');
  row.className = cls.join(' ');
  buttons.forEach((x) => row.appendChild(x));
  return row;
}

/** 弹窗底部主/次按钮对（取消 + 确认） */
export function uiDialogActions(opts: {
  cancelText?: string;
  okText: string;
  okTone?: 'primary' | 'danger';
  onCancel?: () => void;
  onOk: () => void;
}): { row: HTMLDivElement; cancelBtn: HTMLButtonElement; okBtn: HTMLButtonElement } {
  const cancel = uiBtn({ label: opts.cancelText || t('common.cancel'), onClick: opts.onCancel });
  const ok = uiBtn({ label: opts.okText, tone: opts.okTone || 'primary', onClick: opts.onOk });
  const row = uiBtnRow([cancel, ok]);
  return { row, cancelBtn: cancel, okBtn: ok };
}
