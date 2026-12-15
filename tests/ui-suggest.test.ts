// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { uiSuggest } from '../src/core/ui/suggest';
import type { BzSuggestOpts } from '../src/core/ui/types';

function setup(over: Partial<BzSuggestOpts> = {}) {
  const input = document.createElement('input');
  const box = document.createElement('div');
  box.appendChild(input);
  document.body.appendChild(box);
  const onPick = vi.fn();
  const ctl = uiSuggest({
    anchor: input,
    source: () => ['苹果', '香蕉', '橙子', '苹果派'],
    onPick,
    ...over,
  } as BzSuggestOpts);
  return { input, box, ctl, onPick };
}

function items(box: HTMLElement): HTMLButtonElement[] {
  return [...box.querySelectorAll<HTMLButtonElement>('.bzrv-popover-item')];
}

function key(input: HTMLInputElement, key: string): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  input.dispatchEvent(e);
  return e;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('uiSuggest 输入联想', () => {
  it('聚焦列出全部，按 max 截断；输入后按子串过滤', () => {
    const h = setup({ max: 3 });
    h.input.dispatchEvent(new FocusEvent('focus'));
    expect(h.box.querySelector('.bzrv-popover')).toBeTruthy();
    expect(items(h.box)).toHaveLength(3);

    h.input.value = '苹';
    h.input.dispatchEvent(new Event('input'));
    expect(items(h.box).map((b) => b.textContent)).toEqual(['苹果', '苹果派']);
  });

  it('matchOf / keywordsOf 覆盖默认过滤；空结果自动收', () => {
    const h = setup({
      source: () => ['移动电源'],
      matchOf: (_s, cur) => cur !== '不存在',
      keywordsOf: (s) => (s === '移动电源' ? ['充电宝'] : []),
    });
    h.input.dispatchEvent(new FocusEvent('focus'));
    expect(items(h.box)).toHaveLength(1);

    h.input.value = '充电宝';
    h.input.dispatchEvent(new Event('input'));
    expect(items(h.box)).toHaveLength(1);

    h.input.value = '不存在';
    h.input.dispatchEvent(new Event('input'));
    expect(h.box.querySelector('.bzrv-popover')).toBeNull();
  });

  it('当前值高亮；点选回填、回调并收起，同时压一次复弹', () => {
    const h = setup();
    h.input.value = '';
    h.input.dispatchEvent(new Event('input'));
    expect(items(h.box)).toHaveLength(4);

    items(h.box)[1]!.click();
    expect(h.input.value).toBe('香蕉');
    expect(h.onPick).toHaveBeenCalledWith('香蕉');
    expect(h.box.querySelector('.bzrv-popover')).toBeNull();

    // 回焦自动压掉复弹：pick 内部 focus 不应再开
    expect(document.activeElement).toBe(h.input);
    expect(h.box.querySelector('.bzrv-popover')).toBeNull();
  });

  it('图标/标签/提示渲染，字符串图标走 textContent', () => {
    const h = setup({
      iconOf: (s) => (s === '苹果' ? '🍎' : document.createElement('i')),
      labelOf: (s) => `选 ${s}`,
      hintOf: (s) => (s === '香蕉' ? '黄色' : ''),
    });
    h.input.dispatchEvent(new FocusEvent('focus'));
    expect(h.box.querySelector('.bzrv-suggest-ic')?.textContent).toBe('🍎');
    expect(items(h.box)[0]!.textContent).toContain('选 苹果');
    expect(items(h.box)[1]!.querySelector('.bzrv-suggest-hint')?.textContent).toBe('黄色');
  });

  it('方向键循环高亮，Enter 提交高亮项，Escape 只收下拉', () => {
    const h = setup();
    h.input.dispatchEvent(new FocusEvent('focus'));
    key(h.input, 'ArrowDown');
    expect(items(h.box)[0]!.classList.contains('is-on')).toBe(true);
    key(h.input, 'ArrowDown');
    key(h.input, 'ArrowDown');
    expect(items(h.box)[2]!.classList.contains('is-on')).toBe(true);
    key(h.input, 'ArrowDown');
    expect(items(h.box)[3]!.classList.contains('is-on')).toBe(true);
    key(h.input, 'ArrowDown');
    expect(items(h.box)[3]!.classList.contains('is-on')).toBe(true);
    key(h.input, 'ArrowUp');
    expect(items(h.box)[2]!.classList.contains('is-on')).toBe(true);
    key(h.input, 'ArrowUp');
    expect(items(h.box)[1]!.classList.contains('is-on')).toBe(true);

    const enter = key(h.input, 'Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(h.input.value).toBe('香蕉');

    h.input.dispatchEvent(new FocusEvent('focus'));
    const esc = key(h.input, 'Escape');
    expect(esc.defaultPrevented).toBe(false);
    expect(h.box.querySelector('.bzrv-popover')).toBeNull();
  });

  it('Enter 无高亮时放行；外点关闭；detach 清浮层', () => {
    const h = setup({ excludeCurrent: true });
    h.input.value = '苹果';
    h.input.dispatchEvent(new Event('input'));
    const enter = key(h.input, 'Enter');
    expect(enter.defaultPrevented).toBe(false);

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(h.box.querySelector('.bzrv-popover')).toBeNull();

    h.input.dispatchEvent(new FocusEvent('focus'));
    h.ctl.detach();
    expect(h.box.querySelector('.bzrv-popover')).toBeNull();
  });

  it('锚点离场后外点自清监听', () => {
    const h = setup();
    h.input.dispatchEvent(new FocusEvent('focus'));
    h.input.remove();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(h.box.querySelector('.bzrv-popover')).toBeNull();
  });
});

