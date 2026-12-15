// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { closeModelPicker, openModelPicker } from '../src/core/settings-model-picker';

beforeEach(() => {
  document.body.innerHTML = '';
  closeModelPicker();
  vi.restoreAllMocks();
});

describe('模型选择器', () => {
  it('列出模型、当前项置顶并回填', async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    openModelPicker({
      providerLabel: 'DeepSeek', current: 'b', onPick, onClose,
      models: [{ id: 'a', detail: 'A' }, { id: 'b', detail: 'B' }],
    });
    expect(document.body.textContent).toContain('DeepSeek');
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-model-picker-row'));
    expect(rows[0].textContent).toContain('b');
    expect(rows[0].classList.contains('is-current')).toBe(true);
    rows[1].click();
    await new Promise((r) => setTimeout(r, 5));
    expect(onPick).toHaveBeenCalledWith({ id: 'a', detail: 'A' });
    expect(onClose).toHaveBeenCalled();
    expect(document.getElementById('bz-model-picker-popup')).toBeNull();
  });

  it('空列表与未设置当前模型', () => {
    openModelPicker({ providerLabel: 'X', current: '', models: [], onPick: vi.fn() });
    expect(document.body.textContent).toContain('未设置');
    expect(document.querySelector('.bzrv-settings-empty')).toBeTruthy();
    closeModelPicker();
  });

  it('重复打开先关旧窗；遮罩点击关闭', () => {
    const onClose = vi.fn();
    openModelPicker({ providerLabel: 'X', current: 'a', models: [{ id: 'a' }], onPick: vi.fn(), onClose });
    openModelPicker({ providerLabel: 'Y', current: 'a', models: [{ id: 'a' }], onPick: vi.fn() });
    expect(onClose).toHaveBeenCalledTimes(1);
    document.getElementById('bz-model-picker-mask')!.click();
    expect(document.getElementById('bz-model-picker-popup')).toBeNull();
  });

  it('onPick 抛错仍关闭选择器', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    openModelPicker({
      providerLabel: 'X', current: 'a', models: [{ id: 'a' }],
      onPick: () => { throw new Error('bad'); },
    });
    document.querySelector<HTMLElement>('.bzrv-model-picker-row')!.click();
    await new Promise((r) => setTimeout(r, 5));
    expect(document.getElementById('bz-model-picker-popup')).toBeNull();
  });
});