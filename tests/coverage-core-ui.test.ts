// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { uiRail } from '../src/core/ui/rail';
import { uiVSplitter } from '../src/core/ui/splitter';
import { uiChoice } from '../src/core/ui/choice';
import { uiPopover } from '../src/core/ui/popover';
import { uiBtn, uiBtnRow, uiDialogActions, uiIconBtn } from '../src/core/ui/button';

beforeEach(() => {
  document.body.innerHTML = '';
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }) as never;
});

describe('侧栏组件', () => {
  it('分组/子项/选中/展开/底部', () => {
    const onSelect = vi.fn();
    const foot = document.createElement('div');
    const { el, setActive } = uiRail({
      activeId: 'a',
      groups: [
        { label: '组一', items: [
          { id: 'a', label: '甲', icon: 'book', badge: 2 },
          { id: 'b', label: '乙', unread: 3, children: [{ id: 'b1', label: '乙一' }, { id: 'b2', label: '乙二', badge: 1 }] },
        ] },
        { items: [{ id: 'c', label: '丙', icon: 'x' }] },
      ],
      onSelect,
      foot,
    } as never);
    expect(el.querySelectorAll('.bzrv-rail-item').length).toBe(5);
    expect(el.querySelector('.bzrv-rail-foot')).toBeTruthy();
    el.querySelector<HTMLElement>('[data-id="a"]')?.click();
    expect(onSelect).toHaveBeenCalledWith('a');
    const parent = el.querySelector<HTMLElement>('[data-id="b"]')!;
    parent.click();
    expect(parent.classList.contains('sub-open')).toBe(true);
    parent.click();
    expect(parent.classList.contains('sub-open')).toBe(false);
    el.querySelector<HTMLElement>('[data-id="b1"]')?.click();
    expect(onSelect).toHaveBeenCalledWith('b1');
    setActive('c');
    expect(el.querySelector('[data-id="c"]')?.classList.contains('on')).toBe(true);
    setActive('missing');
  });
});

describe('分割线组件', () => {
  it('拖拽、限制、持久化与解绑', () => {
    const wrap = document.createElement('div');
    const left = document.createElement('div');
    const right = document.createElement('div');
    wrap.append(left, right);
    document.body.appendChild(wrap);
    Object.defineProperty(wrap, 'clientWidth', { value: 1000, configurable: true });
    const save = vi.fn();
    const onChange = vi.fn();
    const s = uiVSplitter({
      left, right, minLeft: 200, minRight: 200,
      persist: { load: () => 300, save },
      onChange,
    });
    wrap.appendChild(s.el);
    Object.defineProperty(left, 'getBoundingClientRect', { value: () => ({ width: 300, left: 0, top: 0, right: 300, bottom: 500, height: 500, x: 0, y: 0, toJSON: () => ({}) }), configurable: true });
    s.restore();
    expect(left.style.width).toBe('300px');
    s.flush();
    s.el.dispatchEvent(new MouseEvent('mousedown', { clientX: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 380, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 380, bubbles: true }));
    expect(onChange).toHaveBeenCalled();
    s.detach();
    s.detach();
  });

  it('无记忆/粗指针空转', () => {
    (window.matchMedia as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ matches: true });
    const left = document.createElement('div');
    const right = document.createElement('div');
    const s = uiVSplitter({ left, right });
    s.restore();
    s.flush();
    s.detach();
    expect(s.el.className).toContain('bzrv-vsplit');
  });
});

describe('单选组组件', () => {
  it('点击、键盘、设值、离场摘监听', () => {
    const onChange = vi.fn();
    const { el, setValue, detach } = uiChoice({
      label: '选项',
      value: 'a',
      options: [
        { value: 'a', label: '甲', dot: '#f00' },
        { value: 'b', label: '乙' },
      ],
      onChange,
    } as never);
    document.body.appendChild(el);
    expect(el.querySelectorAll('.bzrv-choice-btn').length).toBe(2);
    el.querySelector<HTMLElement>('[data-value="b"]')?.click();
    expect(onChange).toHaveBeenCalledWith('b');
    setValue('a');
    expect(el.querySelector('[data-value="a"]')?.classList.contains('is-on')).toBe(true);
    const btn = el.querySelector<HTMLElement>('[data-value="b"]')!;
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    el.remove();
    window.dispatchEvent(new Event('resize'));
    detach();
  });

  it('浮岛形态首绘与 resize 同步', () => {
    const { el } = uiChoice({ label: '浮', value: 'a', float: true, options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }], onChange: vi.fn() } as never);
    el.getBoundingClientRect = () => ({ width: 100, left: 0, top: 0, right: 100, bottom: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const a = el.querySelector<HTMLElement>('[data-value="a"]')!;
    a.getBoundingClientRect = () => ({ width: 50, left: 0, top: 0, right: 50, bottom: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(el);
    window.requestAnimationFrame = (cb: FrameRequestCallback) => { cb(0); return 1; };
    window.dispatchEvent(new Event('resize'));
    expect(el.querySelector('.bzrv-choice-seg')).toBeTruthy();
  });
});

describe('浮层与按钮组件', () => {
  it('浮层：开、选、设值、换选项、外点关闭、解绑', () => {
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    const onPick = vi.fn();
    const p = uiPopover({
      anchor,
      value: 'a',
      options: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }],
      onPick,
    } as never);
    p.open();
    expect(document.querySelector('.bzrv-popover')).toBeTruthy();
    document.querySelector<HTMLElement>('[data-id="b"]')?.click();
    expect(onPick).toHaveBeenCalledWith('b');
    p.setValue('a');
    p.open();
    p.setOptions([{ id: 'c', label: '丙' }]);
    document.body.click();
    p.close();
    p.detach();
    p.close();
  });

  it('按钮族：样式、图标、禁用、危险、行、弹窗动作', () => {
    const onClick = vi.fn();
    const b = uiBtn({ label: '保存', tone: 'primary', size: 'sm', chip: true, icon: 'save', onClick } as never);
    expect(b.className).toContain('bzrv-btn--primary');
    expect(b.querySelector('.bzrv-ic')).toBeTruthy();
    b.click();
    expect(onClick).toHaveBeenCalled();
    const ib = uiIconBtn({ icon: 'x', title: '关闭', close: true, lg: true, xs: true, danger: true, on: true, disabled: true } as never);
    expect(ib.disabled).toBe(true);
    expect(ib.hasAttribute('data-danger')).toBe(true);
    expect(uiBtnRow([b], { center: true, grow: true }).className).toContain('bzrv-btn-row--center');
    const cancel = vi.fn();
    const ok = vi.fn();
    const d = uiDialogActions({ okText: '确定', okTone: 'danger', onCancel: cancel, onOk: ok });
    d.cancelBtn.click();
    d.okBtn.click();
    expect(cancel).toHaveBeenCalled();
    expect(ok).toHaveBeenCalled();
    expect(d.row.children.length).toBe(2);
  });
});