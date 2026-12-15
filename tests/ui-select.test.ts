// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const escHandle = { unregister: vi.fn() };
vi.mock('../src/core/esc-manager', () => ({
  escManager: { register: vi.fn(() => escHandle) },
}));
vi.mock('../src/core/ui/icon', () => ({
  uiIcon: () => document.createElement('span'),
}));

import { escManager } from '../src/core/esc-manager';
import { uiSelect } from '../src/core/ui/select';

const options = [
  { value: 'a', label: '苹果' },
  { value: 'b', label: '香蕉' },
  { value: 'c', label: '橙子' },
];

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('uiSelect 下拉', () => {
  it('点击开合，选中选项后回值与关闭', () => {
    const onChange = vi.fn();
    const onOpenChange = vi.fn();
    const select = uiSelect({ options, value: 'b', onChange, onOpenChange });
    document.body.appendChild(select.el);

    expect(select.el.querySelector('.bzrv-select-val')?.textContent).toBe('香蕉');
    select.el.click();
    expect(select.el.getAttribute('aria-expanded')).toBe('true');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(select.el.querySelectorAll('.bzrv-select-item')).toHaveLength(3);
    expect(select.el.querySelector('.bzrv-select-item.is-on')?.textContent).toContain('香蕉');

    select.el.querySelectorAll<HTMLButtonElement>('.bzrv-select-item')[2]!.click();
    expect(onChange).toHaveBeenCalledWith('c');
    expect(select.el.querySelector('.bzrv-select-val')?.textContent).toBe('橙子');
    expect(select.el.querySelector('.bzrv-select-menu')).toBeNull();
    expect(escHandle.unregister).toHaveBeenCalled();
  });

  it('键盘方向键移动高亮，Enter 提交，Escape 只收下拉', () => {
    const onChange = vi.fn();
    const select = uiSelect({ options, value: 'a', onChange });
    document.body.appendChild(select.el);

    select.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(select.el.querySelector('.bzrv-select-item.is-on')?.textContent).toContain('香蕉');
    select.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onChange).toHaveBeenCalledWith('b');
    expect(select.el.getAttribute('aria-expanded')).toBe('false');

    select.el.click();
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const stop = vi.spyOn(esc, 'stopPropagation');
    select.el.dispatchEvent(esc);
    expect(stop).toHaveBeenCalled();
    expect(select.el.querySelector('.bzrv-select-menu')).toBeNull();
  });

  it('setValue 同步显示与打开菜单的选中态', () => {
    const select = uiSelect({ options, value: 'a', onChange: vi.fn(), placeholder: '请选择' });
    document.body.appendChild(select.el);
    select.el.click();

    select.setValue('c');
    expect(select.el.querySelector('.bzrv-select-val')?.textContent).toBe('橙子');
    const items = select.el.querySelectorAll('.bzrv-select-item');
    expect(items[2]!.className).toContain('is-on');
    expect(items[0]!.getAttribute('aria-selected')).toBe('false');
  });

  it('点外部关闭；detach 移除监听并收菜单', () => {
    const select = uiSelect({ options, value: 'a', onChange: vi.fn() });
    document.body.appendChild(select.el);
    select.el.click();
    document.body.click();
    expect(select.el.querySelector('.bzrv-select-menu')).toBeNull();

    select.el.click();
    select.detach();
    expect(select.el.querySelector('.bzrv-select-menu')).toBeNull();
    // detach 后外部点击不再影响
    select.el.click();
    document.body.click();
    expect(select.el.querySelector('.bzrv-select-menu')).toBeTruthy();
  });

  it('空选项与未知值退回占位文案', () => {
    const select = uiSelect({
      options: [],
      value: 'none' as never,
      onChange: vi.fn(),
      placeholder: '无',
    });
    expect(select.el.querySelector('.bzrv-select-val')?.textContent).toBe('无');
    expect(escManager.register).not.toHaveBeenCalled();
  });
});