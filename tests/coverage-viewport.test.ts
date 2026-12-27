// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));
vi.mock('../src/core/ui/bottom-gap', () => ({ CHROME_BOTTOM_VAR: '--chrome-b', syncAllBottomGaps: vi.fn(), syncChromeBottomInset: vi.fn() }));
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock('../src/core/mobile', () => ({ isMobileEnv: () => mobile.value }));

import {
  bindMobileViewport, ensureFocusedVisible, KB_VAR, keyboardInset, keyboardInsetFrom,
  syncMobileViewport, unbindMobileViewport, VVH_VAR,
} from '../src/core/viewport';

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 10));
  await Promise.resolve();
};

beforeEach(() => {
  document.body.innerHTML = '';
  document.documentElement.style.cssText = '';
  document.documentElement.className = '';
  mobile.value = false;
  unbindMobileViewport();
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
});

describe('移动视口 · 纯计算', () => {
  it('键盘高度夹取与异常输入', () => {
    expect(keyboardInsetFrom(800, 500, 20)).toBe(280);
    expect(keyboardInsetFrom(800, 800)).toBe(0);
    expect(keyboardInsetFrom(Number.NaN, 500)).toBe(0);
    expect(keyboardInsetFrom(800, 500, Number.NaN)).toBe(300);
  });

  it('读取 CSS 变量', () => {
    document.documentElement.style.setProperty(KB_VAR, '120');
    expect(keyboardInset()).toBe(120);
    document.documentElement.style.setProperty(KB_VAR, '-2');
    expect(keyboardInset()).toBe(0);
  });
});

describe('移动视口 · 同步', () => {
  it('无 visualViewport 用 innerHeight，并写变量与键盘态', () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: null });
    syncMobileViewport();
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('800px');
    expect(document.documentElement.style.getPropertyValue(KB_VAR)).toBe('0px');
  });

  it('visualViewport 缩小写入 kb 并加类', () => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { height: 500, offsetTop: 10, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    syncMobileViewport();
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('500px');
    expect(document.documentElement.style.getPropertyValue(KB_VAR)).toBe('290px');
    expect(document.documentElement.classList.contains('bzrv-kb-open')).toBe(true);
  });

  it('异常小高度忽略', () => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { height: 50, offsetTop: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    syncMobileViewport();
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('');
  });
});

describe('移动视口 · 焦点可见', () => {
  it('滚到最近可滚动容器内', () => {
    const scroller = document.createElement('div');
    scroller.className = 'bzrv-dialog-body';
    const input = document.createElement('input');
    scroller.appendChild(input);
    document.body.appendChild(scroller);
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 300, height: 200 } as DOMRect);
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top: 280, bottom: 340, height: 60 } as DOMRect);
    ensureFocusedVisible(input);
    expect(scroller.scrollTop).toBeGreaterThan(0);
  });

  it('向上滚与无容器直接返回', () => {
    const scroller = document.createElement('div');
    scroller.className = 'bzrv-page-body';
    const input = document.createElement('input');
    scroller.appendChild(input);
    document.body.appendChild(scroller);
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 300, height: 200 } as DOMRect);
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top: 90, bottom: 110, height: 20 } as DOMRect);
    ensureFocusedVisible(input);
    expect(scroller.scrollTop).toBeLessThan(0);
    const free = document.createElement('input');
    document.body.appendChild(free);
    ensureFocusedVisible(free);
  });
});

describe('移动视口 · 绑定', () => {
  it('挂载事件、重复绑定返回同解绑器、解绑清理', async () => {
    mobile.value = true;
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { height: 600, offsetTop: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    const input = document.createElement('input');
    const scroller = document.createElement('div');
    scroller.className = 'bzrv-overlay-popup';
    scroller.appendChild(input);
    document.body.appendChild(scroller);
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 300, height: 300 } as DOMRect);
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top: 290, bottom: 340, height: 50 } as DOMRect);

    const off1 = bindMobileViewport();
    const off2 = bindMobileViewport();
    expect(off2).toBe(off1);
    input.focus();
    document.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('orientationchange'));
    await flush();
    off1();
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('');
    expect(document.documentElement.style.getPropertyValue(KB_VAR)).toBe('');
    expect(document.documentElement.classList.contains('bzrv-kb-open')).toBe(false);
  });

  it('首帧同步延后到下一帧：绑定当下不量视口，下一帧才写；绑定后立刻解绑则不再写', async () => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { height: 640, offsetTop: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    const off = bindMobileViewport();
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('');
    await new Promise((r) => setTimeout(r, 60));
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('640px');
    off();
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('');

    const off2 = bindMobileViewport();
    off2();
    await new Promise((r) => setTimeout(r, 60));
    expect(document.documentElement.style.getPropertyValue(VVH_VAR)).toBe('');
  });

  it('未挂载时解绑是空操作', () => {
    unbindMobileViewport();
    expect(true).toBe(true);
  });
});