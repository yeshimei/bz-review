// @vitest-environment jsdom
import './helpers/dom-setup';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { openPluginMarket, watchPluginAppear } from '../src/core/plugin-market';

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe('插件市场指路', () => {
  it('没有 setting 时静默退出', () => {
    openPluginMarket(undefined, 'bz Reader');
    expect(document.body.childElementCount).toBe(0);
  });

  it('打开第三方插件页，点浏览并填入搜索词', async () => {
    vi.useFakeTimers();
    const tab = document.createElement('div');
    tab.className = 'vertical-tab-content';
    const browse = document.createElement('button');
    browse.className = 'mod-cta';
    tab.appendChild(browse);
    document.body.appendChild(tab);
    browse.addEventListener('click', () => {
      const modal = document.createElement('div');
      modal.className = 'modal-container';
      const input = document.createElement('input');
      input.type = 'search';
      modal.appendChild(input);
      const item = document.createElement('div');
      item.className = 'community-item';
      item.textContent = 'bz review';
      modal.appendChild(item);
      document.body.appendChild(modal);
      input.addEventListener('input', () => undefined);
      (input as any).scrollIntoView = vi.fn();
    });
    const setting = { open: vi.fn(), openTabById: vi.fn() };
    openPluginMarket({ setting } as never, 'bz review');
    expect(setting.open).toHaveBeenCalled();
    expect(setting.openTabById).toHaveBeenCalledWith('community-plugins');
    await vi.advanceTimersByTimeAsync(200);
    const input = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    await vi.advanceTimersByTimeAsync(250);
    expect(input.value).toBe('bz review');
    await vi.advanceTimersByTimeAsync(500);
  });

  it('空搜索词只点浏览', async () => {
    vi.useFakeTimers();
    const tab = document.createElement('div');
    tab.className = 'vertical-tab-content';
    const browse = document.createElement('button');
    browse.className = 'mod-cta';
    tab.appendChild(browse);
    document.body.appendChild(tab);
    openPluginMarket({ setting: { open: vi.fn(), openTabById: vi.fn() } } as never, '  ');
    await vi.advanceTimersByTimeAsync(200);
    expect(document.querySelector('input[type="search"]')).toBeNull();
  });
});

describe('等待插件出现', () => {
  it('出现后回调并停止', async () => {
    vi.useFakeTimers();
    const app: any = { plugins: { manifests: {} } };
    const cb = vi.fn();
    const stop = watchPluginAppear(app, 'bz-reader', cb, { intervalMs: 10, timeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(15);
    expect(cb).not.toHaveBeenCalled();
    app.plugins.manifests['bz-reader'] = {};
    await vi.advanceTimersByTimeAsync(15);
    expect(cb).toHaveBeenCalledTimes(1);
    stop();
  });

  it('超时后停止，取消函数幂等', async () => {
    vi.useFakeTimers();
    const cb = vi.fn();
    const stop = watchPluginAppear({} as never, 'x', cb, { intervalMs: 10, timeoutMs: 20 });
    await vi.advanceTimersByTimeAsync(50);
    expect(cb).not.toHaveBeenCalled();
    stop();
    stop();
  });
});