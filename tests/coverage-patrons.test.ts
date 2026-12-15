// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import {
  _resetPatronsForTests, _setPatronsHttpForTests, currentPatrons, normalizePatron,
  onPatronsChange, parsePatrons, PATRON_CACHE_KEY, PATRON_CACHE_TTL_MS, PATRON_REFRESH_GAP_MS,
  patronsFetchedAt, patronsStatus, refreshPatrons,
} from '../src/review/ui/patrons';

const valid = { name: '包仔', amount: 12.345, date: '2026-01-02', message: '  支持  ' };
const json = (list: unknown[]) => JSON.stringify({ patrons: list });

beforeEach(() => {
  window.localStorage.clear();
  _resetPatronsForTests();
});

describe('支持者名单 · 解析', () => {
  it('合法记录与各类坏记录', () => {
    expect(normalizePatron(valid)).toMatchObject({ name: '包仔', amount: 12.35, date: '2026-01-02', message: '支持' });
    expect(normalizePatron({ ...valid, amount: 'patron' })).toMatchObject({ amount: 'patron' });
    expect(normalizePatron(null)).toBeNull();
    expect(normalizePatron([])).toBeNull();
    expect(normalizePatron({ ...valid, name: '' })).toBeNull();
    expect(normalizePatron({ ...valid, name: 'x'.repeat(41) })).toBeNull();
    expect(normalizePatron({ ...valid, amount: '12' })).toBeNull();
    expect(normalizePatron({ ...valid, amount: 0 })).toBeNull();
    expect(normalizePatron({ ...valid, amount: 100000 })).toBeNull();
    expect(normalizePatron({ ...valid, date: '2026-02-30' })).toBeNull();
    expect(normalizePatron({ ...valid, date: '1999-01-01' })).toBeNull();
    expect(normalizePatron({ ...valid, message: 1 })).toMatchObject({ name: '包仔' });
  });

  it('整份 JSON 的边界', () => {
    expect(parsePatrons('{bad')).toBeNull();
    expect(parsePatrons(1)).toBeNull();
    expect(parsePatrons({})).toBeNull();
    expect(parsePatrons({ patrons: [] })).toEqual([]);
    expect(parsePatrons(json([{ bad: true }]))).toBeNull();
    const list = parsePatrons(json([
      { name: '旧', amount: 1, date: '2025-01-01' },
      { name: '新', amount: 2, date: '2026-01-01' },
    ]));
    expect(list?.[0].name).toBe('新');
  });
});

describe('支持者名单 · 缓存与拉取', () => {
  it('从本地缓存恢复并给出状态与时间', () => {
    window.localStorage.setItem(PATRON_CACHE_KEY, JSON.stringify({
      v: 1, at: 123, list: [{ name: '缓存', amount: 1, date: '2026-01-01' }],
    }));
    expect(currentPatrons()[0].name).toBe('缓存');
    expect(patronsFetchedAt()).toBe(123);
    expect(patronsStatus()).toBe('ready');
  });

  it('坏缓存被忽略', () => {
    window.localStorage.setItem(PATRON_CACHE_KEY, '{bad');
    expect(currentPatrons()).toEqual([]);
    window.localStorage.setItem(PATRON_CACHE_KEY, JSON.stringify({ v: 2, list: [] }));
    _resetPatronsForTests();
    expect(patronsStatus()).toBe('idle');
  });

  it('拉取成功、写缓存、通知订阅者', async () => {
    _setPatronsHttpForTests(async () => json([valid]));
    const seen = vi.fn();
    const off = onPatronsChange(seen);
    expect(await refreshPatrons({ force: true })).toBe(true);
    expect(currentPatrons()).toHaveLength(1);
    expect(patronsStatus()).toBe('ready');
    expect(seen).toHaveBeenCalled();
    expect(window.localStorage.getItem(PATRON_CACHE_KEY)).toContain('包仔');
    off();
    await refreshPatrons({ force: true });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('TTL 内直接复用；60 秒内失败不重复请求', async () => {
    _setPatronsHttpForTests(async () => json([valid]));
    await refreshPatrons({ force: true });
    const http = vi.fn(async () => null);
    _setPatronsHttpForTests(http);
    expect(await refreshPatrons()).toBe(false);
    expect(http).not.toHaveBeenCalled();
    expect(Date.now() - patronsFetchedAt()).toBeLessThan(PATRON_CACHE_TTL_MS);
  });

  it('首次失败进入 failed 并通知；无新内容返回 false', async () => {
    _setPatronsHttpForTests(async () => null);
    const seen = vi.fn();
    onPatronsChange(seen);
    expect(await refreshPatrons({ force: true })).toBe(false);
    expect(patronsStatus()).toBe('failed');
    expect(seen).toHaveBeenCalled();
    _setPatronsHttpForTests(async () => 'not json');
    expect(await refreshPatrons({ force: true })).toBe(false);
  });

  it('并发调用复用同一个请求', async () => {
    let resolve: ((v: string | null) => void) | null = null;
    const http = vi.fn(() => new Promise<string | null>((r) => { resolve = r; }));
    _setPatronsHttpForTests(http);
    const a = refreshPatrons({ force: true });
    const b = refreshPatrons({ force: true });
    resolve?.(json([valid]));
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(http).toHaveBeenCalled();
  });

  it('节流窗口内不重复尝试', async () => {
    _setPatronsHttpForTests(async () => null);
    await refreshPatrons({ force: true });
    const http = vi.fn(async () => json([valid]));
    _setPatronsHttpForTests(http);
    expect(await refreshPatrons()).toBe(false);
    expect(http).not.toHaveBeenCalled();
    expect(Date.now()).toBeGreaterThan(PATRON_REFRESH_GAP_MS - 1);
  });
});