/**
 * DOM 工具：notice / createOverlay / swallowNextClick。
 * 长按、旧图标按钮与全局浮层登记表已随调用点清零退役。
 */
import { bindMaskDismiss } from './mask-dismiss';
import { notice } from './notice';
import { allocZ, topifyZ } from './z-order';

/** 失败态/未显示态的隐藏 display（运行时赋值，非主题静态样式） */
const DISPLAY_NONE = 'none';

/** notice(msg, dur)：统一走自绘通知系统（自动语义归类，ticket 25 替代原生 Notice） */
export { notice };

/** 层级发号（ADR-0067 动态 z-index）：overlay 显示时发号，谁后显示谁在上 */
export { allocZ, topifyZ };

/** swallowNextClick()：拖拽收尾防线——吞掉紧随本次拖拽结束的终端 click（issue 222）。
 *  拖拽中 mousedown 落在面板、mouseup 落在遮罩/列表行时，浏览器把 click 派发到两者的
 *  公共祖先，误触发「点遮罩关闭」「行点击」等冒泡语义。capture 一次性拦截：click 触发
 *  即自毁；若未触发（如鼠标移出窗口松开）则下次 mousedown 撤防，不吞正常点击。
 *  键盘激活的 click（R12）无坐标（clientX/Y === 0）且无前置 mousedown（撤防监听不触发），
 *  直接放行不吞——否则「窗口外松手 → 回窗先键盘激活按钮」时第一次 Enter 被误吞。 */
export function swallowNextClick(): void {
  const swallow = (e: MouseEvent) => {
    // 键盘 click 无坐标：不属于拖拽残影，放行（监听保持武装等真正的终端 click）
    if (e.clientX === 0 && e.clientY === 0) return;
    document.removeEventListener('click', swallow, true);
    e.stopPropagation();
  };
  const disarm = () => {
    document.removeEventListener('click', swallow, true);
  };
  document.addEventListener('click', swallow, true);
  document.addEventListener('mousedown', disarm, { capture: true, once: true });
}

/** createOverlay(opts)：{maskId, popupId, onMaskClick, width, maxWidth} → {mask, popup, topify}
 *  z-index 动态分配（ADR-0067）：创建时发号一次（创建即显示的场景够用）；
 *  show/hide 复用的面板每次显示调 topify() 重新发号，保证「谁后显示谁在上」。 */
export function createOverlay(opts: {
  maskId: string;
  popupId: string;
  onMaskClick?: () => void;
  width?: string;
  maxWidth?: number;
}): { mask: HTMLDivElement; popup: HTMLDivElement; topify: () => void } {
  const mask = createDiv();
  mask.id = opts.maskId;
  mask.className = 'bzrv-overlay-mask';
  mask.style.display = DISPLAY_NONE;
  // 点遮罩关闭：手势配对判据（见 core/mask-dismiss.ts）——跨元素松手（弹窗内选字划到
  // 遮罩、遮罩上误按滑回弹窗）不算点击，只有明确的按下+抬起都在遮罩本体上才关
  if (typeof opts.onMaskClick === 'function') bindMaskDismiss(mask, opts.onMaskClick);
  const popup = createDiv();
  popup.id = opts.popupId;
  popup.className = 'bzrv-overlay-popup';
  popup.style.display = DISPLAY_NONE;
  /* 宽度走变量而不是写死行内值：桌面保持 90% / maxWidth，手机端由抽屉档把变量
     覆盖成 100%，否则行内样式会压过「铺满宽」的媒体查询（2026-12-05 遗留弹窗实测）。 */
  popup.style.width = opts.width || 'var(--bzrv-overlay-w, 90%)';
  popup.style.maxWidth = opts.maxWidth
    ? `var(--bzrv-overlay-maxw, min(${opts.maxWidth}px, calc(100vw - 32px)))`
    : 'var(--bzrv-overlay-maxw, 400px)';
  topifyZ(mask, popup);
  return {
    mask,
    popup,
    topify: () => topifyZ(mask, popup),
  };
}
