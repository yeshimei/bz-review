// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { DEFAULT_SETTINGS } from '../src/settings';
import { setSettingsProvider, setSettingsSaver } from '../src/core/settings-provider';
import {
  CommitWarn,
  bindValue,
  parseClampedNumber,
  renderSettingsInto,
  resolveNumberBound,
  safePersist,
  selectDisplayValue,
  selectOptionsOf,
  selectOptionsSignature,
  type SettingsSchema,
} from '../src/core/settings-schema';
import { reviewSettingsSchema } from '../src/review/settings-schema';
import { t } from '../src/i18n';

const save = vi.fn(async () => undefined);

function settings() {
  return {
    ...DEFAULT_SETTINGS,
    storagePath: 'bz-review/storage',
    language: 'zh',
    accent: 'copper' as const,
    reviewDailyLimit: 30,
    enableAutoNotify: true,
  };
}

function anyManager(): never {
  return new Proxy({}, {
    get: (_t, prop) => {
      if (prop === 'then') return undefined;
      return vi.fn(async () => []);
    },
  }) as never;
}

beforeEach(() => {
  document.body.innerHTML = '';
  save.mockClear();
  setSettingsProvider(() => settings());
  setSettingsSaver(save);
});

describe('core 设置渲染器 · 全行型', () => {
  it('十二类行都能渲染，控件与显隐都接上', async () => {
    let flag = true;
    const local: Record<string, unknown> = {
      text: 'abc',
      textarea: '多行',
      secret: 'sk-test',
      number: 5,
      select: 'b',
      toggle: true,
      slider: 3,
      path: 'a/b',
    };
    const schema: SettingsSchema = {
      groups: [
        {
          name: '全行型',
          icon: 'settings',
          rows: [
            { type: 'text', name: '文本', desc: '说明', help: '帮助', binding: { get: () => String(local.text), set: (v) => (local.text = v), save }, placeholder: '占位', inputMode: 'search', nameAddon: { text: '附加', onClick: () => undefined } },
            { type: 'textarea', name: '多行', binding: { get: () => String(local.textarea), set: (v) => (local.textarea = v), save }, actions: [{ text: '填入', onClick: () => undefined }] },
            { type: 'secret', name: '密钥', binding: { get: () => String(local.secret), set: (v) => (local.secret = v), save } },
            { type: 'number', name: '数字', binding: { get: () => Number(local.number), set: (v) => (local.number = v), save }, min: 1, max: (s) => (s.reviewDailyLimit > 0 ? 10 : undefined), step: 1 },
            { type: 'select', name: '下拉', binding: { get: () => String(local.select), set: (v) => (local.select = v), save }, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
            { type: 'toggle', name: '开关', binding: { get: () => Boolean(local.toggle), set: (v) => (local.toggle = v), save } },
            { type: 'slider', name: '滑条', binding: { get: () => Number(local.slider), set: (v) => (local.slider = v), save }, min: 0, max: 10, step: 1, actions: [{ text: '试听', onClick: () => undefined }] },
            { type: 'path', name: '路径', mode: 'single', binding: { get: () => String(local.path), set: (v) => (local.path = v), save }, buttonText: '选择', okText: '好', emptyText: '空', fallbackValue: () => '回退' },
            { type: 'button', name: '按钮行', buttonText: '执行', onClick: () => undefined },
            { type: 'info', name: '信息行', desc: '只读', actions: [{ text: '去', onClick: () => undefined }] },
            { type: 'list', name: '列表', items: [{ key: 'a', label: '甲', sub: '说明', imageUrl: 'x.png' }, { key: 'b', label: '乙' }], onChange: () => undefined },
            { type: 'custom', name: '自定义', render: (body) => { body.createDiv({ text: '自定义内容' }); }, onRefresh: () => undefined },
            { type: 'text', name: '隐藏行', binding: { get: () => String(local.text), set: (v) => (local.text = v), save }, visibleWhen: () => flag },
          ],
        },
      ],
    };
    const handle = renderSettingsInto(document.body, schema);
    expect(document.body.querySelectorAll('.setting-item').length).toBeGreaterThan(10);
    expect(document.body.textContent).toContain('自定义内容');
    expect(document.body.textContent).toContain('甲');

    // 文本输入 → 防抖落盘；blur 立即落盘
    const inputs = Array.from(document.body.querySelectorAll<HTMLInputElement>('input'));
    for (const input of inputs) {
      input.value = '改过';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('blur'));
    }
    await new Promise((r) => setTimeout(r, 900));
    expect(save).toHaveBeenCalled();

    // 开关/下拉/滑条都点一遍
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('input[type="checkbox"], select, input[type="range"]'))) {
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.click();
      else if (el instanceof HTMLSelectElement) { el.selectedIndex = el.options.length - 1; el.dispatchEvent(new Event('change', { bubbles: true })); }
      else el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // 自定义行按钮与行内动作（跳过会开文件夹选择器的路径行）
    for (const b of Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))) {
      if (['填入', '试听', '执行', '去'].includes(b.textContent?.trim() ?? '')) b.click();
    }
    flag = false;
    handle.refresh();
    expect(document.body.querySelector('.bzrv-setting-hidden')).toBeTruthy();
  });

  it('设置动作按钮走异步状态、失败不抛', async () => {
    const schema: SettingsSchema = {
      groups: [{ name: '动作', rows: [
        { type: 'text', name: '带动作', binding: { get: () => 'x', set: () => undefined, save }, actions: [
          { text: '同步', onClick: () => undefined },
          { text: '异步', stateful: true, onClick: async () => undefined },
          { text: '失败', stateful: true, onClick: async () => { throw new Error('boom'); } },
          { text: '隐藏', hidden: true, onClick: () => undefined },
        ] },
      ] }],
    };
    renderSettingsInto(document.body, schema);
    for (const b of Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))) b.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain('带动作');
  });

  it('函数型选项、刷新键与 secret 眼睛都覆盖', async () => {
    const local: Record<string, unknown> = { pick: 'c', refreshText: '旧', num: 100 };
    const schema: SettingsSchema = {
      groups: [{ name: '联动', rows: [
        { type: 'select', name: '函数选项', binding: { get: () => String(local.pick), set: (v) => (local.pick = v), save }, options: () => [{ value: 'c', label: 'C' }, { value: 'd', label: 'D' }], refreshKey: 'language' },
        { type: 'text', name: '刷新文本', binding: { get: () => String(local.refreshText), set: (v) => (local.refreshText = v), save }, refreshKey: 'language', placeholder: () => '动态' },
        { type: 'secret', name: '眼睛', binding: { get: () => 'secret', set: () => undefined, save } },
        { type: 'number', name: '函数上限', binding: { get: () => Number(local.num), set: (v) => (local.num = v), save }, max: () => 10 },
      ] }],
    };
    const handle = renderSettingsInto(document.body, schema);
    // secret 眼睛按钮
    const eye = document.body.querySelector<HTMLButtonElement>('.setting-item-extra-button, button');
    eye?.click();
    // 改文本触发任意行重求值 → refreshKey / 函数 options / placeholder
    const text = document.body.querySelector<HTMLInputElement>('input[type="text"]');
    if (text) { text.value = '新'; text.dispatchEvent(new Event('input', { bubbles: true })); }
    handle.refresh();
    expect(document.body.textContent).toContain('函数选项');
  });

  it('review 设置 schema：构造 + 渲染不炸，主要分组都在', async () => {
    const schema = reviewSettingsSchema({ app: {} as never, dataManager: anyManager() });
    expect(schema.groups.length).toBeGreaterThan(4);
    const handle = renderSettingsInto(document.body, schema);
    expect(document.body.querySelectorAll('.setting-item').length).toBeGreaterThan(10);
    handle.refresh();
    await Promise.resolve();
  });
});

describe('做题卡设置组（review 第 3、9、10 条）', () => {
  const quizPlan = () => reviewSettingsSchema({ app: {} as never, dataManager: anyManager() }).groups.find((g) => g.name === '做题卡')!;

  it('打乱出题顺序 / 打乱选项顺序 / 复习时显示的题目 都是独立行，不受「用做题测难度」控制', () => {
    const rows = quizPlan().rows as any[];
    const shuffle = rows.find((r) => r.type === 'toggle' && 'key' in r.binding && r.binding.key === 'shuffleQuestions');
    const shuffleOpts = rows.find((r) => r.type === 'toggle' && 'key' in r.binding && r.binding.key === 'shuffleOptions');
    const scope = rows.find((r) => r.name === t('settings.quiz.reviewScope'));
    for (const row of [shuffle, shuffleOpts, scope]) {
      expect(row).toBeTruthy();
      expect(row!.isChild).not.toBe(true);
      expect(row!.visibleWhen).toBeUndefined();
    }
  });

  it('关掉「用做题测难度」时，三条独立行仍然显示', () => {
    setSettingsProvider(() => ({ ...settings(), forceQuizForReview: false }));
    const schema = reviewSettingsSchema({ app: {} as never, dataManager: anyManager() });
    const handle = renderSettingsInto(document.body, schema);
    const text = document.body.textContent ?? '';
    expect(text).toContain(t('settings.quiz.shuffle'));
    expect(text).toContain(t('settings.quiz.shuffleOptions'));
    expect(text).toContain(t('settings.quiz.reviewScope'));
    handle.refresh();
  });

  it('帮助与描述文案口径统一：forceHelp 不再把打乱写成子项，三条设置描述都提三种做题方式', () => {
    expect(t('settings.quiz.forceHelp')).not.toContain('打乱');
    for (const key of ['settings.quiz.shuffleDesc', 'settings.quiz.shuffleOptionsDesc', 'settings.quiz.reviewScopeDesc']) {
      const text = t(key);
      expect(text).toContain('做题卡');
      expect(text).toContain('做题冲刺');
      expect(text).toContain('做题练习');
    }
  });
});

describe('设置纯函数', () => {
  it('数字解析与边界', () => {
    expect(parseClampedNumber('')).toBeNull();
    expect(parseClampedNumber('x')).toBeNull();
    expect(parseClampedNumber('5', 1, 3)).toBe(3);
    expect(parseClampedNumber('0', 1, 3)).toBe(1);
    expect(resolveNumberBound(undefined, {} as never)).toBeUndefined();
    expect(resolveNumberBound(7, {} as never)).toBe(7);
    expect(resolveNumberBound(() => Number.NaN, {} as never)).toBeUndefined();
    expect(resolveNumberBound(() => 4, {} as never)).toBe(4);
  });

  it('选项求值与显示值回落', () => {
    const opts = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    expect(selectOptionsOf(opts, {} as never)).toBe(opts);
    expect(selectOptionsOf(() => opts, {} as never)).toEqual(opts);
    expect(selectOptionsSignature(opts)).toBe('a\u0001b');
    expect(selectDisplayValue(() => 'b', opts)).toBe('b');
    expect(selectDisplayValue(() => 'x', opts)).toBe('a');
    expect(selectDisplayValue(() => null, opts)).toBe('a');
  });

  it('CommitWarn 只在变更时提示一次', () => {
    const fn = vi.fn();
    const warn = new CommitWarn('a', fn);
    warn.fire('a');
    warn.fire('b');
    warn.fire('c');
    expect(fn).toHaveBeenCalledTimes(1);
    warn.fire('a');
    warn.fire('b');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('bindValue 键直绑与外部绑定', async () => {
    const s = settings();
    setSettingsProvider(() => s);
    const k = bindValue({ key: 'reviewDailyLimit' });
    expect(k.read()).toBe(30);
    k.write(9);
    await k.persist();
    expect(s.reviewDailyLimit).toBe(9);

    const ext = bindValue({ get: () => 'x', set: vi.fn(), save: vi.fn() });
    expect(ext.read()).toBe('x');
    ext.write('y');
    await ext.persist();
    expect(ext.read()).toBe('x');
  });

  it('safePersist 吞掉同步异常与异步拒绝', async () => {
    safePersist(() => { throw new Error('sync'); }, '同步');
    safePersist(() => Promise.reject(new Error('async')), '异步');
    await Promise.resolve();
    await Promise.resolve();
    expect(true).toBe(true);
  });
});