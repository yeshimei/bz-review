// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import {
  _resetRemoteSourceForTests,
  _setProbeHttpForTests,
  BAD_TTL_MS,
  BUDGET_MS,
  fetchFirstValid,
  healthyOrder,
  markBad,
  probeSources,
  proxyUrl,
  PROBE_TTL_MS,
  SOURCE_ORDER,
  TIMEOUT_JSON_MS,
  withBust,
} from '../src/data/remote-source';

const manifest = '{"id":"bz-reader"}';

beforeEach(() => {
  _resetRemoteSourceForTests();
  vi.useRealTimers();
});

describe('三源取数', () => {
  it('地址工具', () => {
    expect(withBust('https://x/a')).toContain('?t=');
    expect(withBust('https://x/a?q=1')).toContain('&t=');
    expect(proxyUrl('https://x')).toContain('https://x');
  });

  it('标坏与健康顺序回退', () => {
    const now = 1_000_000;
    markBad('github', now);
    expect(healthyOrder(now)).toEqual(['proxy', 'gitee']);
    markBad('proxy', now);
    markBad('gitee', now);
    expect(healthyOrder(now)).toEqual([...SOURCE_ORDER]);
    expect(healthyOrder(now + BAD_TTL_MS + 1)).toEqual([...SOURCE_ORDER]);
    expect(SOURCE_ORDER).toEqual(['github', 'proxy', 'gitee']);
  });

  it('探活并发合并、结果缓存与清坏标记', async () => {
    const calls: string[] = [];
    _setProbeHttpForTests(async (url) => {
      calls.push(url);
      return url.includes('gitee') ? 'no' : manifest;
    });
    const a = probeSources();
    const b = probeSources();
    expect(a).toBe(b);
    await a;
    expect(calls).toHaveLength(3);
    expect(healthyOrder()).toEqual(['github', 'proxy']);
    await probeSources();
    expect(calls).toHaveLength(3);
    markBad('github');
    expect(healthyOrder()).toEqual(['proxy']);
    _resetRemoteSourceForTests();
    _setProbeHttpForTests(async () => {
      throw new Error('x');
    });
    await expect(probeSources()).rejects.toThrow('x');
    expect(healthyOrder()).toEqual([...SOURCE_ORDER]);
  });

  it('探活十秒后过期会重探', async () => {
    vi.useFakeTimers();
    let calls = 0;
    _setProbeHttpForTests(async () => { calls += 1; return manifest; });
    await probeSources();
    expect(calls).toBe(3);
    vi.advanceTimersByTime(PROBE_TTL_MS + 1);
    await probeSources();
    expect(calls).toBe(6);
  });

  it('取第一份合法正文；失败标坏、内容不合法换源不标坏', async () => {
    const tried: string[] = [];
    const text = await fetchFirstValid(async (id) => {
      tried.push(id);
      if (id === 'github') return 'bad';
      if (id === 'proxy') return null;
      return 'good';
    }, (t) => t === 'good');
    expect(text).toEqual({ text: 'good', source: 'gitee' });
    expect(tried).toEqual(['github', 'proxy', 'gitee']);
    expect(healthyOrder()).toEqual(['github', 'gitee']);
  });

  it('抛错算拿不到、超预算直接返回、全不合法返回 null', async () => {
    const res = await fetchFirstValid(async () => { throw new Error('x'); }, () => true, { budgetMs: 0 });
    expect(res).toBeNull();
    const res2 = await fetchFirstValid(async () => { throw new Error('x'); }, () => true, { budgetMs: BUDGET_MS });
    expect(res2).toBeNull();
    expect(healthyOrder()).toEqual(['github', 'proxy', 'gitee']);
    const res3 = await fetchFirstValid(async () => 'bad', () => false, { timeoutMs: TIMEOUT_JSON_MS });
    expect(res3).toBeNull();
    expect(healthyOrder()).toEqual(['github', 'proxy', 'gitee']);
  });

  it('默认超时参数与已过期预算', async () => {
    const res = await fetchFirstValid(async () => 'ok', () => true, { budgetMs: -1 });
    expect(res).toBeNull();
  });
});