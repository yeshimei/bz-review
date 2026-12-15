// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers: Array<{ close: () => void; isVisible: () => boolean }> = [];
vi.mock('../src/core/esc-manager', () => ({
  escManager: {
    register: (_id: string, h: { close: () => void; isVisible: () => boolean }) => {
      handlers.push(h);
      return { unregister: vi.fn() };
    },
  },
}));
vi.mock('../src/core/z-order', () => ({ topifyZ: vi.fn() }));
vi.mock('../src/core/scope', () => ({ markOwned: vi.fn() }));

import { attachHelpTip } from '../src/core/ui/help-tip';

function anchor(): HTMLElement {
  const el = document.createElement('div');
  el.textContent = '标题';
  el.getBoundingClientRect = () => ({
    width: 100, height: 20, top: 100, left: 50, right: 150, bottom: 120, x: 50, y: 100, toJSON: () => ({}),
  });
  document.body.appendChild(el);
  return el;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  document.body.innerHTML = '';
  handlers.length = 0;
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
});

describe('行级说明浮窗', () => {
  it('悬停 180ms 才开，移开 140ms 后收；正文按空行与列表拆分', async () => {
    const a = anchor();
    attachHelpTip(a, { text: '第一段\n\n- 项目一\n- 项目二' });
    a.dispatchEvent(new MouseEvent('mouseenter'));
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();
    await sleep(200);
    const pop = document.body.querySelector<HTMLElement>('.bzrv-help-pop')!;
    expect(pop).toBeTruthy();
    expect(pop.querySelectorAll('.bzrv-help-p')).toHaveLength(1);
    expect(pop.querySelectorAll('.bzrv-help-li')).toHaveLength(2);
    expect(a.classList.contains('is-open')).toBe(true);

    a.dispatchEvent(new MouseEvent('mouseleave'));
    await sleep(170);
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();
    expect(a.classList.contains('is-open')).toBe(false);
  });

  it('点击钉住，移开不关；再点关闭；外点与滚动关闭', async () => {
    const a = anchor();
    attachHelpTip(a, { text: '说明' });
    a.click();
    expect(document.body.querySelector('.bzrv-help-pop')).toBeTruthy();

    a.dispatchEvent(new MouseEvent('mouseleave'));
    await sleep(170);
    expect(document.body.querySelector('.bzrv-help-pop')).toBeTruthy();

    await sleep(260);
    a.click();
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();

    a.click();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();

    a.click();
    document.dispatchEvent(new Event('scroll', { bubbles: true }));
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();
  });

  it('ESC 句柄可见性与关闭；全局只留一个浮窗', () => {
    const a = anchor();
    const b = anchor();
    attachHelpTip(a, { text: 'A', skinClassName: 'bz-sp-skin' });
    attachHelpTip(b, { text: 'B' });

    a.click();
    const popA = document.body.querySelector<HTMLElement>('.bzrv-help-pop')!;
    expect(popA.className).toContain('bz-sp-skin');
    expect(handlers.at(-1)!.isVisible()).toBe(true);

    b.click();
    expect(document.body.querySelectorAll('.bzrv-help-pop')).toHaveLength(1);
    expect(document.body.querySelector('.bzrv-help-pop')?.textContent).toBe('B');
    expect(a.classList.contains('is-open')).toBe(false);

    handlers.at(-1)!.close();
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();
  });

  it('锚点离场后不再开；关掉后计时器不会误开', async () => {
    const a = anchor();
    attachHelpTip(a, { text: '说明' });
    a.remove();
    a.dispatchEvent(new MouseEvent('mouseenter'));
    await sleep(220);
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();

    document.body.appendChild(a);
    a.dispatchEvent(new MouseEvent('mouseenter'));
    a.dispatchEvent(new MouseEvent('mouseleave'));
    await sleep(220);
    expect(document.body.querySelector('.bzrv-help-pop')).toBeNull();
  });
});