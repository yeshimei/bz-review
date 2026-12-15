// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/core/dom', () => ({ swallowNextClick: vi.fn() }));
vi.mock('../src/core/ui/global-fullscreen', () => ({ GLOBAL_FULL_CLASS: 'bzrv-global-full' }));

import { swallowNextClick } from '../src/core/dom';
import { uiResizable } from '../src/core/ui/resize';

function setup(rect = { width: 400, height: 300 }) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  el.getBoundingClientRect = () => ({
    width: rect.width,
    height: rect.height,
    top: 0,
    left: 0,
    right: rect.width,
    bottom: rect.height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  return el;
}

function mouse(type: string, x: number, y: number, button = 0): MouseEvent {
  return new MouseEvent(type, { clientX: x, clientY: y, button, bubbles: true, cancelable: true });
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.body.style.userSelect = '';
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  window.matchMedia = (() => ({ matches: false })) as never;
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('uiResizable 边缘缩放', () => {
  it('悬停热区切换光标，热区外复位', () => {
    const el = setup();
    const r = uiResizable(el);
    el.dispatchEvent(mouse('mousemove', 399, 150));
    expect(el.style.cursor).toBe('ew-resize');
    el.dispatchEvent(mouse('mousemove', 200, 299));
    expect(el.style.cursor).toBe('ns-resize');
    el.dispatchEvent(mouse('mousemove', 399, 299));
    expect(el.style.cursor).toBe('nwse-resize');
    el.dispatchEvent(mouse('mousemove', 100, 100));
    expect(el.style.cursor).toBe('');
    el.dispatchEvent(mouse('mouseleave', 0, 0));
    r.detach();
  });

  it('拖右缘改宽、拖下缘改高，拖拽后吞一次点击', () => {
    const el = setup();
    const onChange = vi.fn();
    uiResizable(el, { onChange });

    el.dispatchEvent(mouse('mousedown', 399, 150));
    document.dispatchEvent(mouse('mousemove', 499, 150));
    expect(el.style.width).toBe('500px');
    expect(el.style.height).toBe('300px');
    expect(el.classList.contains('bzrv-sized')).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(500, 300);
    expect(document.body.style.userSelect).toBe('none');

    document.dispatchEvent(mouse('mouseup', 499, 150));
    expect(swallowNextClick).toHaveBeenCalled();
    expect(document.body.style.userSelect).toBe('');
    expect(el.style.cursor).toBe('');
  });

  it('意图尺寸受最小/硬上限钳制，右缘与下缘互不拉低', () => {
    const el = setup();
    uiResizable(el, { minW: 350, minH: 260, maxW: 450, maxH: 400 });

    el.dispatchEvent(mouse('mousedown', 399, 150));
    document.dispatchEvent(mouse('mousemove', 900, 150));
    expect(el.style.width).toBe('450px');
    expect(el.style.height).toBe('300px');

    document.dispatchEvent(mouse('mouseup', 900, 150));
    el.dispatchEvent(mouse('mousedown', 200, 299));
    document.dispatchEvent(mouse('mousemove', 200, -100));
    expect(el.style.width).toBe('450px');
    expect(el.style.height).toBe('260px');
    document.dispatchEvent(mouse('mouseup', 200, -100));
  });

  it('视口 92% 上限与窗口缩放跟帧', () => {
    const el = setup({ width: 900, height: 700 });
    uiResizable(el, { maxW: 2000, maxH: 2000 });
    el.dispatchEvent(mouse('mousedown', 899, 350));
    document.dispatchEvent(mouse('mousemove', 1200, 350));
    expect(el.style.width).toBe('920px');
    document.dispatchEvent(mouse('mouseup', 1200, 350));

    Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(el.style.width).toBe('460px');
  });

  it('尺寸记忆：挂载恢复，拖拽后防抖落盘，flush 立即落盘', () => {
    vi.useFakeTimers();
    const el = setup();
    const save = vi.fn();
    const load = vi.fn(() => ({ w: 380, h: 280 }));
    const r = uiResizable(el, { persist: { load, save } });
    expect(load).toHaveBeenCalled();
    expect(el.style.width).toBe('380px');
    expect(el.style.height).toBe('280px');

    el.dispatchEvent(mouse('mousedown', 399, 140));
    document.dispatchEvent(mouse('mousemove', 479, 140));
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(299);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledWith(480, 280);

    document.dispatchEvent(mouse('mousemove', 579, 140));
    r.flush();
    expect(save).toHaveBeenLastCalledWith(580, 280);
    expect(save).toHaveBeenCalledTimes(2);
    document.dispatchEvent(mouse('mouseup', 579, 140));
    r.detach();
  });

  it('全屏类与触屏环境空转', () => {
    const el = setup();
    el.classList.add('bzrv-global-full');
    uiResizable(el);
    el.dispatchEvent(mouse('mousedown', 399, 150));
    document.dispatchEvent(mouse('mousemove', 500, 150));
    expect(el.style.width).toBe('');
    el.classList.remove('bzrv-global-full');

    window.matchMedia = (() => ({ matches: true })) as never;
    const r = uiResizable(el);
    expect(r.flush).toBeTypeOf('function');
    r.detach();
  });

  it('detach 后不再响应拖拽，右键不进入拖拽', () => {
    const el = setup();
    const r = uiResizable(el);
    el.dispatchEvent(mouse('mousedown', 399, 150, 2));
    document.dispatchEvent(mouse('mousemove', 499, 150));
    expect(el.style.width).toBe('');
    document.dispatchEvent(mouse('mouseup', 499, 150));

    r.detach();
    el.dispatchEvent(mouse('mousedown', 399, 150));
    document.dispatchEvent(mouse('mousemove', 499, 150));
    expect(el.style.width).toBe('');
  });
});


