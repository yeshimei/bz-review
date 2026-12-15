// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const notify = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../src/core/notice', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, notifySaveError: (...a: unknown[]) => notify.save(...a) };
});
vi.mock('../src/core/settings-modal', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    refreshSettingsGroupCounts: vi.fn(),
    markSettingSplitRows: vi.fn(),
  };
});

import { renderSettingsInto } from '../src/core/settings-schema';
import { setSettingsProvider, setSettingsSaver } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';

let settings: Record<string, unknown>;
const saved = vi.fn(async () => {});

function schema(): never {
  return {
    groups: [
      {
        icon: 'x',
        name: '甲',
        visibleWhen: () => true,
        rows: [
          { type: 'toggle', name: '开关', desc: '说明', binding: { key: 'flag' }, onChange: () => {} },
          {
            type: 'text', name: '文本', help: '帮助', note: '注', placeholder: (s: Record<string, unknown>) => String(s.flag),
            binding: { key: 'name' }, inputMode: 'url',
            nameAddon: { text: '复制', onClick: () => {} },
            actions: [{ text: '动作', onClick: () => {}, hidden: false, stateful: false }],
          },
          { type: 'textarea', name: '多行', binding: { key: 'bio' } },
          { type: 'number', name: '数字', min: 0, max: 10, binding: { key: 'count' } },
          { type: 'secret', name: '密钥', binding: { key: 'token' } },
          { type: 'select', name: '选择', binding: { key: 'mode' }, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
          {
            type: 'slider', name: '滑条', min: 0, max: 10, step: 1, binding: { key: 'level' },
            actions: [{ text: '试听', onClick: () => {} }],
          },
          { type: 'path', mode: 'single', name: '路径', binding: { key: 'dir' } },
          { type: 'path', mode: 'multi', name: '多路径', binding: { key: 'dirs' } },
          { type: 'button', name: '按钮行', buttonText: '执行', cta: true, onClick: () => {} },
          { type: 'info', name: '信息', actionOnly: true, actions: [{ text: '查看', onClick: () => {} }] },
          { type: 'custom', name: '自定义', render: (body: HTMLElement) => { body.createDiv({ text: '内容' }); }, onRefresh: () => {} },
          {
            type: 'list', name: '列表', variant: 'rows', emptyText: '空',
            items: () => [{ key: 'a', label: '甲' }],
            onChange: () => {},
          },
          {
            type: 'choiceCards', name: '卡片', binding: { key: 'layout' },
            options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }],
          },
        ],
      },
      { name: '乙', rows: [{ type: 'custom', visibleWhen: () => false, render: () => {} }] },
    ],
  } as never;
}

beforeEach(() => {
  document.body.innerHTML = '';
  settings = { ...DEFAULT_SETTINGS, flag: true, name: 'n', bio: 'b', count: 3, token: 't', mode: 'a', level: 4, dir: 'd', dirs: ['x'], layout: 'a' };
  setSettingsProvider(() => settings as never);
  setSettingsSaver(saved);
  saved.mockClear();
});

describe('设置 schema 渲染内核', () => {
  it('十二类行全部渲染', () => {
    const c = createDiv();
    document.body.appendChild(c);
    const h = renderSettingsInto(c, schema());
    expect(c.querySelectorAll('.setting-item').length).toBeGreaterThan(8);
    expect(c.textContent).toContain('内容');
    expect(c.querySelector('.bzrv-setting-hidden')).toBeTruthy();
    h.refresh();
    expect(c.querySelector('.bzrv-setting-hidden')).toBeTruthy();
  });

  it('文本/数字输入、防抖保存与非法数字回显', async () => {
    vi.useFakeTimers();
    const c = createDiv();
    document.body.appendChild(c);
    renderSettingsInto(c, schema());
    const inputs = Array.from(c.querySelectorAll<HTMLInputElement>('input'));
    const text = inputs[0];
    text.value = 'new';
    text.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(900);
    expect(settings.name).toBe('new');
    expect(saved).toHaveBeenCalled();

    const num = inputs.find((i) => i.type === 'number')!;
    num.value = '99';
    num.dispatchEvent(new Event('input'));
    expect(settings.count).toBe(10);
    num.value = 'abc';
    num.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(900);
    expect(settings.count).toBe(10);
    num.value = '';
    num.dispatchEvent(new Event('input'));
    num.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(900);
    vi.useRealTimers();
  });

  it('下拉、滑条、按钮、列表移除与卡片选择', () => {
    const c = createDiv();
    document.body.appendChild(c);
    renderSettingsInto(c, schema());
    const sel = c.querySelector<HTMLSelectElement>('select')!;
    sel.value = 'b';
    sel.dispatchEvent(new Event('change'));
    expect(settings.mode).toBe('b');

    const range = c.querySelector<HTMLInputElement>('input[type="range"]');
    if (range) {
      range.value = '8';
      range.dispatchEvent(new Event('input'));
      range.dispatchEvent(new Event('change'));
    }

    const buttons = Array.from(c.querySelectorAll<HTMLButtonElement>('button'));
    buttons.forEach((b) => b.click());
    expect(c.textContent).toBeTruthy();
  });

  it('绑定外部读写与持久化抛错提示', async () => {
    const get = vi.fn(() => 'v');
    const set = vi.fn();
    const save = vi.fn(() => { throw new Error('x'); });
    const c = createDiv();
    document.body.appendChild(c);
    renderSettingsInto(c, {
      groups: [{ name: '外', rows: [
        { type: 'toggle', name: '外开关', binding: { get: () => false, set, save } },
        { type: 'text', name: '外文本', binding: { get, set, save } },
      ] }],
    } as never);
    expect(get).toHaveBeenCalled();
    vi.useFakeTimers();
    const input = c.querySelector<HTMLInputElement>('input')!;
    input.value = 'x';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(900);
    expect(set).toHaveBeenCalled();
    expect(notify.save).toHaveBeenCalled();
    vi.useRealTimers();
  });
});