// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: any) => {
    const popup = document.createElement('div');
    popup.innerHTML = o.content;
    document.body.appendChild(popup);
    return { popup, close: vi.fn(() => popup.remove()) };
  },
}));
const paid = vi.hoisted(() => ({ value: false }));
vi.mock('../src/data/entitlement', () => ({ FREE_ITEM_LIMIT: 50, isPaid: () => paid.value }));
const ext = vi.fn();
vi.mock('../src/review/ui/links-bridge', () => ({ openExternalUrl: (...a: unknown[]) => ext(...a) }));
vi.mock('../src/review/ui/bzr-data', () => ({ currentQqGroupNumber: () => '123', activePurchaseUrl: () => 'https://buy' }));
const copy = vi.fn();
vi.mock('../src/review/ui/group-bridge', () => ({ copyReviewGroupId: (...a: unknown[]) => copy(...a) }));
vi.mock('../src/i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, isChinesePurchase: () => true };
});

import { uiChip } from '../src/core/ui/chip';
import { uiCardChoice } from '../src/core/ui/cardpick';
import { openQuotaUpgradeDialog, openReviewUnlockDialog, unlockDialogHtml } from '../src/review/ui/unlock-dialog';

beforeEach(() => {
  document.body.innerHTML = '';
  ext.mockReset();
  copy.mockReset();
  paid.value = false;
});

describe('胶囊 chip', () => {
  it('选中/软选中/锁定/计数/删除', () => {
    const remove = vi.fn();
    const c = uiChip({ label: '标签', selected: true, count: 2, removable: true, onRemove: remove });
    expect(c.className).toContain('bzrv-chip--on');
    expect(c.getAttribute('aria-pressed')).toBe('true');
    expect(c.textContent).toContain('2');
    const x = c.querySelector<HTMLElement>('.bzrv-chip-x')!;
    x.click();
    expect(remove).toHaveBeenCalledTimes(1);
    x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('软选中、禁用、锁定不出现删除', () => {
    const c = uiChip({ label: 'x', selectedSoft: true, disabled: true, locked: true, removable: true });
    expect(c.className).toContain('bzrv-chip--sel');
    expect(c.className).toContain('locked');
    expect(c.disabled).toBe(true);
    expect(c.querySelector('.bzrv-chip-x')).toBeNull();
    expect(c.getAttribute('aria-pressed')).toBe('true');
  });

  it('未声明选中态不加 aria-pressed，点击回调', () => {
    const onClick = vi.fn();
    const c = uiChip({ label: '动作', icon: 'x', title: '提示', onClick });
    expect(c.hasAttribute('aria-pressed')).toBe(false);
    c.click();
    expect(onClick).toHaveBeenCalled();
  });
});

describe('卡片单选组', () => {
  const opts = () => ({ value: 'a' as 'a' | 'b', label: '布局', className: 'extra', options: [{ value: 'a' as const, label: '甲', prevClass: 'p1' }, { value: 'b' as const, label: '乙' }], onChange: vi.fn() });

  it('渲染、点击切换与重复点击不触发', () => {
    const o = opts();
    const { el } = uiCardChoice(o);
    const [a, b] = Array.from(el.querySelectorAll<HTMLElement>('.bzrv-cardpick-card'));
    expect(a.getAttribute('aria-checked')).toBe('true');
    b.click();
    expect(o.onChange).toHaveBeenCalledWith('b');
    expect(b.getAttribute('aria-checked')).toBe('true');
    b.click();
    expect(o.onChange).toHaveBeenCalledTimes(1);
    expect(el.className).toContain('extra');
  });

  it('方向键循环与 setValue', () => {
    const o = opts();
    const { el, setValue } = uiCardChoice(o);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(o.onChange).toHaveBeenCalledWith('b');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(o.onChange).toHaveBeenCalledWith('a');
    setValue('b');
    expect(el.querySelector('[data-value="b"]')?.getAttribute('aria-checked')).toBe('true');
  });
});

describe('高级功能弹窗', () => {
  it('对照表含额度与不限', () => {
    const html = unlockDialogHtml(false, '原因');
    expect(html).toContain('原因');
    expect(html).toContain('50');
    expect(html).toContain('不限');
  });

  it('免费版显示购买与群按钮', () => {
    openReviewUnlockDialog();
    document.querySelector<HTMLElement>('[data-act="unlockbuy"]')?.click();
    expect(ext).toHaveBeenCalledWith('https://buy');
    document.querySelector<HTMLElement>('[data-act="unlockgroup"]')?.click();
    expect(copy).toHaveBeenCalled();
  });

  it('付费版不显示购买；额度入口带原因', () => {
    paid.value = true;
    openReviewUnlockDialog();
    expect(document.querySelector('[data-act="unlockbuy"]')).toBeNull();
    openQuotaUpgradeDialog();
    expect(document.body.textContent).toContain('50');
  });
});