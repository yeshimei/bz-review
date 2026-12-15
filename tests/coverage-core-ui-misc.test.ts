// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const modalMock = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: { content?: string }) => {
    const popup = document.createElement('div');
    if (o.content) popup.innerHTML = o.content;
    const mask = document.createElement('div');
    document.body.append(mask, popup);
    const close = vi.fn(() => { popup.remove(); mask.remove(); });
    modalMock.open(popup);
    return { popup, mask, close };
  },
}));

import { uiSegmented } from '../src/core/ui/segmented';
import { uiField, uiInput } from '../src/core/ui/field';
import { uiStat } from '../src/core/ui/stat';
import { uiSearch } from '../src/core/ui/search';
import { uiSwitch } from '../src/core/ui/switch';
import { uiMainHead } from '../src/core/ui/mainhead';
import { uiMobStrip } from '../src/core/ui/mobstrip';
import { uiProgress } from '../src/core/ui/progress';
import { uiRange } from '../src/core/ui/slider';
import { isShown, topMainPanel, visibleMainPanels } from '../src/core/ui/main-panel';
import { boxLogicalPoint, boxLogicalRect, fitRotatedBox, hostLocalPx } from '../src/core/landscape';
import { bindSwipeTurn } from '../src/core/gesture';
import { formatHotkey, openHotkeySettings, readHotkeys } from '../src/core/hotkeys';
import { afterHostSettingsClosed, closeHostSettings } from '../src/core/ui/host-settings';
import { openUpdateNote, updateNoteHtml } from '../src/core/update-note';
import { armRowBtnReset, setRowBtnState, shortFailReason, ROW_BTN_RESET_MS } from '../src/core/settings-btn-state';
import { devAutoOpen } from '../src/core/dev-auto-open';

beforeEach(() => {
  document.body.innerHTML = '';
  modalMock.open.mockReset();
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('分段控件', () => {
  const opts = () => ({
    value: 'a' as 'a' | 'b' | 'c',
    label: '分组',
    options: [
      { value: 'a' as const, label: '甲' },
      { value: 'b' as const, label: '乙' },
      { value: 'c' as const, label: '丙' },
    ],
    onChange: vi.fn(),
  });

  it('渲染、点击、方向键循环与 setValue', () => {
    const o = opts();
    const { el, setValue } = uiSegmented(o);
    const btns = Array.from(el.querySelectorAll<HTMLButtonElement>('.bzrv-segmented-btn'));
    expect(btns).toHaveLength(3);
    expect(btns[0].getAttribute('aria-checked')).toBe('true');
    btns[1].click();
    expect(o.onChange).toHaveBeenCalledWith('b');
    expect(btns[1].classList.contains('is-on')).toBe(true);
    btns[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(o.onChange).toHaveBeenLastCalledWith('c');
    btns[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(o.onChange).toHaveBeenLastCalledWith('a');
    btns[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(o.onChange).toHaveBeenLastCalledWith('c');
    btns[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    setValue('b');
    expect(btns[1].getAttribute('aria-checked')).toBe('true');
    expect(btns[0].getAttribute('aria-checked')).toBe('false');
  });

  it('无 label 与自定义类', () => {
    const { el } = uiSegmented({ ...opts(), label: undefined, className: 'x' });
    expect(el.className).toContain('x');
    expect(el.querySelector('.bzrv-sr-only')?.textContent).toBe('');
  });
});

describe('表单字段', () => {
  it('输入框属性、错误类与 onInput', () => {
    const onInput = vi.fn();
    const inp = uiInput({ placeholder: '搜', value: 'v', type: 'search', error: true, disabled: true, onInput });
    expect(inp.type).toBe('search');
    expect(inp.placeholder).toBe('搜');
    expect(inp.value).toBe('v');
    expect(inp.disabled).toBe(true);
    expect(inp.className).toContain('bzrv-input--error');
    inp.value = 'x';
    inp.dispatchEvent(new Event('input'));
    expect(onInput).toHaveBeenCalledWith('x');
  });

  it('可标记控件用 label，文字控件用 div 且 error 加类', () => {
    const input = uiInput({});
    const a = uiField({ label: '名字', control: input, error: '错了' });
    expect(a.tagName).toBe('LABEL');
    expect(a.querySelector('.bzrv-field-error')?.textContent).toBe('错了');
    expect(input.className).toContain('bzrv-input--error');

    const sw = uiSwitch({ checked: false });
    const b = uiField({ label: '开关', control: sw.el, desc: '说明' });
    expect(b.tagName).toBe('DIV');
    expect(b.querySelector('.bzrv-field-desc')?.textContent).toBe('说明');

    const c = uiField({ control: uiInput({ type: 'hidden' }) });
    expect(c.tagName).toBe('DIV');
  });
});

describe('统计卡与搜索框', () => {
  it('统计卡 tone/hint/图标/点击/键盘', () => {
    const onClick = vi.fn();
    const el = uiStat({ label: '待复习', num: 12, tone: 'warn', hint: '今天', icon: 'calendar', click: true, onClick } as never);
    expect(el.className).toContain('bzrv-stat--warn');
    expect(el.className).toContain('bzrv-stat--click');
    expect(el.querySelector('.bzrv-stat-hint')?.textContent).toBe('今天');
    expect(el.querySelector('.bzrv-icon, .bzrv-ic')).toBeTruthy();
    el.click();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    expect(onClick).toHaveBeenCalledTimes(3);
    expect(el.getAttribute('role')).toBe('button');
  });

  it('无点击时不可聚焦', () => {
    const el = uiStat({ label: 'x', num: 0 });
    expect(el.hasAttribute('tabindex')).toBe(false);
  });

  it('搜索框清除钮显隐、清值与 setValue', () => {
    const onInput = vi.fn();
    const s = uiSearch({ placeholder: '搜', value: 'a', onInput });
    const clear = s.el.querySelector<HTMLButtonElement>('.bzrv-search-clear')!;
    expect(clear.hidden).toBe(false);
    clear.click();
    expect(s.input.value).toBe('');
    expect(onInput).toHaveBeenCalled();
    expect(clear.hidden).toBe(true);
    s.input.value = 'b';
    s.input.dispatchEvent(new Event('input'));
    expect(clear.hidden).toBe(false);
    s.setValue('');
    expect(clear.hidden).toBe(true);
    const noClear = uiSearch({ clearable: false });
    expect(noClear.el.querySelector('.bzrv-search-clear')).toBeNull();
    noClear.syncClear();
  });
});

describe('开关与头行', () => {
  it('点击、键盘、禁用与 setChecked', () => {
    const onChange = vi.fn();
    const { el, setChecked, setDisabled } = uiSwitch({ checked: false, onChange });
    el.click();
    expect(onChange).toHaveBeenCalledWith(true);
    expect(el.getAttribute('aria-checked')).toBe('true');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    expect(onChange).toHaveBeenCalledTimes(3);
    setChecked(true);
    setDisabled(true);
    expect(el.getAttribute('aria-disabled')).toBe('true');
    expect(el.tabIndex).toBe(-1);
    el.click();
    expect(onChange).toHaveBeenCalledTimes(3);
    setDisabled(false);
    expect(el.tabIndex).toBe(0);
  });

  it('头行标题、计数与主按钮', () => {
    const onClick = vi.fn();
    const h = uiMainHead({ title: '标题', count: '3', action: { label: '新增', icon: 'plus', onClick } } as never);
    expect(h.el.querySelector('.bzrv-main-title')?.textContent).toBe('标题');
    expect(h.el.querySelector('.bzrv-main-count')?.textContent).toBe('3');
    h.setCount('');
    expect(h.el.querySelector<HTMLElement>('.bzrv-main-count')!.style.display).toBe('none');
    h.setCount('9');
    expect(h.el.querySelector('.bzrv-main-count')?.textContent).toBe('9');
    h.setTitle('新');
    expect(h.el.querySelector('.bzrv-main-title')?.textContent).toBe('新');
    h.el.querySelector<HTMLButtonElement>('button')!.click();
    expect(onClick).toHaveBeenCalled();
  });
});

describe('移动横滑条与进度', () => {
  it('渲染圆点、点击切换与 setValue', () => {
    const onChange = vi.fn();
    const { el, setValue } = uiMobStrip({
      items: [{ id: 'a', label: '甲', dot: 'red' }, { id: 'b', label: '乙' }],
      value: 'a',
      onChange,
    } as never);
    const chips = Array.from(el.querySelectorAll<HTMLButtonElement>('.bzrv-mobstrip-chip'));
    expect(chips).toHaveLength(2);
    expect(chips[0].querySelector('.bzrv-mobstrip-dot')).toBeTruthy();
    chips[1].click();
    expect(onChange).toHaveBeenCalledWith('b');
    expect(chips[1].classList.contains('is-on')).toBe(true);
    setValue('a');
    expect(chips[0].classList.contains('is-on')).toBe(true);
  });

  it('进度条钳制与样式', () => {
    const p = uiProgress({ thin: true, tone: 'ok', value: 120 });
    expect(p.el.className).toContain('bzrv-progress--thin');
    expect(p.el.className).toContain('bzrv-progress--ok');
    const fill = p.el.querySelector<HTMLElement>('i')!;
    expect(fill.style.width).toBe('100%');
    p.setValue(-5);
    expect(fill.style.width).toBe('0%');
    p.setValue(Number.NaN);
    expect(fill.style.width).toBe('0%');
    p.setValue(33);
    expect(fill.style.width).toBe('33%');
    const q = uiProgress();
    expect(q.el.querySelector<HTMLElement>('i')!.style.width).toBe('');
  });

  it('滑条属性与回调', () => {
    const onInput = vi.fn();
    const onChange = vi.fn();
    const r = uiRange({ min: 0, max: 10, step: 2, value: 4, className: 'x', disabled: true, onInput, onChange } as never);
    expect(r.min).toBe('0');
    expect(r.max).toBe('10');
    expect(r.step).toBe('2');
    expect(r.value).toBe('4');
    expect(r.disabled).toBe(true);
    r.value = '6';
    r.dispatchEvent(new Event('input'));
    r.dispatchEvent(new Event('change'));
    expect(onInput).toHaveBeenCalledWith(6);
    expect(onChange).toHaveBeenCalledWith(6);
  });
});

describe('主面板与软横屏', () => {
  it('可见判断与层级排序', () => {
    const a = document.createElement('div');
    a.className = 'bzrv-main-panel';
    const b = document.createElement('div');
    b.className = 'bzrv-main-panel';
    b.style.zIndex = '10';
    const hidden = document.createElement('div');
    hidden.className = 'bzrv-main-panel';
    hidden.hidden = true;
    document.body.append(a, b, hidden);
    expect(isShown(a)).toBe(true);
    expect(isShown(hidden)).toBe(false);
    expect(isShown(null)).toBe(false);
    expect(visibleMainPanels()).toEqual([a, b]);
    expect(topMainPanel()).toBe(b);
    b.remove();
    expect(topMainPanel()).toBe(a);
    a.remove();
    expect(topMainPanel()).toBeNull();
    expect(visibleMainPanels()).toEqual([]);
  });

  it('fitRotatedBox 竖屏对调、桌面不转与兜底', () => {
    const panel = document.createElement('div');
    panel.getBoundingClientRect = () => ({ left: 10, top: 20, width: 300, height: 600, right: 310, bottom: 620, x: 10, y: 20, toJSON() {} }) as DOMRect;
    const box = document.createElement('div');
    const r = fitRotatedBox(box, panel, true);
    expect(r).toEqual({ rot: true, w: 600, h: 300 });
    expect(box.classList.contains('is-rot90')).toBe(true);
    expect(box.style.left).toBe('-140px');
    const d = fitRotatedBox(box, panel, false);
    expect(d).toEqual({ rot: false, w: 300, h: 600 });
    expect(box.classList.contains('is-rot90')).toBe(false);
    expect(fitRotatedBox(box, null, true)).toBeNull();
    panel.getBoundingClientRect = () => ({ width: 10, height: 10, left: 0, top: 0, right: 10, bottom: 10, x: 0, y: 0, toJSON() {} }) as DOMRect;
    expect(fitRotatedBox(box, panel, true)).toBeNull();
  });

  it('boxLogicalPoint / Rect / hostLocalPx 非旋转', () => {
    const box = document.createElement('div');
    box.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 100, right: 300, bottom: 150, x: 100, y: 50, toJSON() {} }) as DOMRect;
    expect(boxLogicalPoint(box, 120, 70)).toEqual({ x: 20, y: 20 });
    expect(boxLogicalRect(box, 120, 70, 220, 120)).toEqual({ left: 20, top: 20, right: 120, bottom: 70 });
    const host = document.createElement('div');
    box.appendChild(host);
    host.getBoundingClientRect = () => ({ left: 120, top: 80, width: 50, height: 40, right: 170, bottom: 120, x: 120, y: 80, toJSON() {} }) as DOMRect;
    expect(hostLocalPx(host, 130, 100)).toEqual({ x: 10, y: 20 });
  });

  it('boxLogicalPoint / hostLocalPx 旋转态', () => {
    const box = document.createElement('div');
    box.classList.add('is-rot90');
    Object.defineProperty(box, 'offsetWidth', { value: 200, configurable: true });
    Object.defineProperty(box, 'offsetHeight', { value: 100, configurable: true });
    box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 200, right: 100, bottom: 200, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const p = boxLogicalPoint(box, 50, 150);
    expect(p).toEqual({ x: 150, y: 50 });
    const rect = boxLogicalRect(box, 0, 100, 100, 180);
    expect(rect.left).toBeLessThan(rect.right);
    const host = document.createElement('div');
    box.appendChild(host);
    host.getBoundingClientRect = () => ({ left: 20, top: 20, width: 60, height: 80, right: 80, bottom: 100, x: 20, y: 20, toJSON() {} }) as DOMRect;
    expect(hostLocalPx(host, 50, 100)).not.toBeNull();
    const empty = document.createElement('div');
    box.appendChild(empty);
    empty.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} }) as DOMRect;
    expect(hostLocalPx(empty, 0, 0)).toBeNull();
  });
});

describe('触屏手势', () => {
  function touch(el: HTMLElement, type: string, x: number, y: number): void {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'touches', { value: type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }] });
    el.dispatchEvent(ev);
  }

  it('纵向/横向滑动各翻一幕，仅触发一次', () => {
    const el = document.createElement('div');
    const go = vi.fn();
    const off = bindSwipeTurn(el, go);
    touch(el, 'touchstart', 10, 100);
    touch(el, 'touchmove', 10, 40);
    touch(el, 'touchmove', 10, 20);
    expect(go).toHaveBeenCalledWith(1);
    touch(el, 'touchend', 0, 0);
    touch(el, 'touchstart', 10, 100);
    touch(el, 'touchmove', 100, 100);
    expect(go).toHaveBeenLastCalledWith(-1);
    touch(el, 'touchmove', 10, 10);
    expect(go).toHaveBeenCalledTimes(2);
    touch(el, 'touchcancel', 0, 0);
    touch(el, 'touchstart', 0, 0);
    touch(el, 'touchmove', 100, 100);
    expect(go).toHaveBeenLastCalledWith(-1);
    touch(el, 'touchstart', 0, 100);
    touch(el, 'touchmove', 0, 40);
    expect(go).toHaveBeenLastCalledWith(1);
    off();
    touch(el, 'touchstart', 0, 0);
    touch(el, 'touchmove', 0, 100);
    expect(go).toHaveBeenCalledTimes(4);
  });

  it('无触点与移动前取消', () => {
    const el = document.createElement('div');
    const go = vi.fn();
    bindSwipeTurn(el, go);
    touch(el, 'touchstart', 0, 0);
    touch(el, 'touchend', 0, 0);
    touch(el, 'touchmove', 100, 100);
    expect(go).not.toHaveBeenCalled();
  });
});

describe('快捷键', () => {
  it('格式化按键与读取', () => {
    expect(formatHotkey({ modifiers: ['Mod', 'Shift'], key: 'ArrowLeft' })).toBe('Ctrl + Shift + ←');
    expect(formatHotkey({ modifiers: [], key: 'a' })).toBe('A');
    expect(formatHotkey({ modifiers: ['Alt'], key: ' ' })).toBe('Alt + Space');
    const app = { hotkeyManager: { getHotkeys: (id: string) => (id === 'a' ? [{ modifiers: [], key: 'x' }] : []) } };
    const rows = readHotkeys(app as never, [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }]);
    expect(rows[0].keys).toEqual(['X']);
    expect(rows[1].keys).toEqual([]);
    expect(readHotkeys(undefined, [{ id: 'b', label: '乙' }])[0].keys).toEqual([]);
    expect(readHotkeys({ hotkeyManager: { getHotkeys: () => { throw new Error('x'); } } } as never, [{ id: 'a', label: '甲' }])[0].keys).toEqual([]);
  });

  it('打开设置页并填搜索框', () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const openTabById = vi.fn();
    openHotkeySettings({ setting: { open, openTabById } } as never, '命令');
    expect(open).toHaveBeenCalled();
    expect(openTabById).toHaveBeenCalledWith('hotkeys');
    const box = document.createElement('div');
    box.className = 'mod-hotkeys';
    const input = document.createElement('input');
    input.type = 'search';
    box.appendChild(input);
    document.body.appendChild(box);
    vi.advanceTimersByTime(140);
    expect(input.value).toBe('命令');
  });

  it('找不到搜索框也不报错', () => {
    vi.useFakeTimers();
    openHotkeySettings(undefined, 'x');
    vi.advanceTimersByTime(140);
    expect(true).toBe(true);
  });
});

describe('宿主设置交接', () => {
  it('无 modal 直接执行，并尽量关宿主设置', () => {
    const close = vi.fn();
    const el = document.createElement('div');
    const run = vi.fn();
    afterHostSettingsClosed({ setting: { close } } as never, el, run);
    expect(close).toHaveBeenCalled();
    expect(run).toHaveBeenCalled();
    expect(closeHostSettings({ setting: { close } }, el)).toBeNull();
  });

  it('有 modal 关闭按钮并等待离场', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    host.className = 'modal-container is-visible';
    const btn = document.createElement('button');
    btn.className = 'modal-close-button';
    btn.addEventListener('click', () => host.classList.remove('is-visible'));
    host.appendChild(btn);
    document.body.appendChild(host);
    const el = document.createElement('div');
    host.appendChild(el);
    const run = vi.fn();
    afterHostSettingsClosed({}, el, run);
    expect(run).toHaveBeenCalled();
  });

  it('关闭按钮缺失走宿主 setting.close，超时也执行', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    host.className = 'modal-container is-visible';
    (host as unknown as { find: (s: string) => Element | null }).find = (s: string) => host.querySelector(s);
    document.body.appendChild(host);
    const el = document.createElement('div');
    host.appendChild(el);
    const close = vi.fn();
    const run = vi.fn();
    afterHostSettingsClosed({ setting: { close } }, el, run, 100);
    expect(close).toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalled();
  });
});

describe('更新提醒', () => {
  it('正文转义与打开/关闭', () => {
    expect(updateNoteHtml('1.0', '<b>')).toContain('&lt;b&gt;');
    const h = openUpdateNote('1.0', '1.1');
    const popup = modalMock.open.mock.calls[0][0] as HTMLElement;
    popup.querySelector<HTMLElement>('[data-role="updignore"]')!.click();
    expect(document.body.querySelector('.bzrv-upd')).toBeNull();
    h.close();
    const h2 = openUpdateNote('1.0', '1.2');
    h2.close();
  });
});

describe('行内按钮三态', () => {
  it('失败原因映射', () => {
    expect(shortFailReason(new Error('请求超时'))).toBeTruthy();
    expect(shortFailReason(new Error('已取消'))).toBeTruthy();
    expect(shortFailReason(new Error('未配置 API 密钥'))).toBeTruthy();
    expect(shortFailReason('401 unauthorized')).toBeTruthy();
    expect(shortFailReason('500 服务错误')).toBeTruthy();
    expect(shortFailReason('network')).toBeTruthy();
    expect(shortFailReason('JSON 解析失败')).toBeTruthy();
    expect(shortFailReason({})).toBeTruthy();
  });

  it('busy/ok/fail/idle 与定时恢复', () => {
    vi.useFakeTimers();
    const btn = document.createElement('button');
    setRowBtnState(undefined, 'busy', '测试');
    setRowBtnState(btn, 'busy', '测试');
    expect(btn.disabled).toBe(true);
    expect(btn.className).toContain('busy');
    setRowBtnState(btn, 'ok', '测试', undefined, '已是最新');
    expect(btn.textContent).toBe('已是最新');
    setRowBtnState(btn, 'fail', '测试', '这是一段很长很长的失败原因');
    expect(btn.textContent!.length).toBeLessThanOrEqual(6);
    setRowBtnState(btn, 'idle', '测试');
    expect(btn.textContent).toBe('测试');
    armRowBtnReset(btn, '测试');
    armRowBtnReset(undefined, '测试');
    setRowBtnState(btn, 'ok', '测试');
    armRowBtnReset(btn, '测试');
    vi.advanceTimersByTime(ROW_BTN_RESET_MS);
    expect(btn.textContent).toBe('测试');
    expect(btn.disabled).toBe(false);
  });
});

describe('开发直达', () => {
  it('文件缺失/坏 JSON/空命令/正常执行', async () => {
    vi.useFakeTimers();
    const execute = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mk = (read: () => Promise<string>, exists = true) => ({
      vault: { adapter: { exists: async () => exists, read } },
      commands: { executeCommandById: execute },
    });
    devAutoOpen(mk(async () => '{"command":"x"}', false) as never, 'CONFIG');
    await Promise.resolve();
    devAutoOpen(mk(async () => '{bad') as never, 'CONFIG');
    await Promise.resolve();
    devAutoOpen(mk(async () => '{"command":""}') as never, 'CONFIG/');
    await Promise.resolve();
    devAutoOpen(mk(async () => '{"command":" cmd "}') as never, 'CONFIG/');
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(600);
    expect(execute).toHaveBeenCalledWith('cmd');
    devAutoOpen({ vault: {} } as never, 'CONFIG');
    devAutoOpen({ vault: { adapter: { read: async () => '{"command":"x"}' } }, commands: { executeCommandById: () => { throw new Error('x'); } } } as never, 'CONFIG');
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(600);
    warn.mockRestore();
  });
});