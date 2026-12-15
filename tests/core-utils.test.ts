import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => {
  const actual = await vi.importActual<typeof import('obsidian')>('obsidian');
  const moment = (await import('moment')).default;
  return { ...actual, moment };
});

vi.mock('../src/core/notice', () => ({
  notice: vi.fn(),
}));

import {
  armClipboardClear,
  bytesEqual,
  cancelClipboardClear,
  cmpZh,
  copySensitiveText,
  debounce,
  escapeHtml,
  escapeYamlText,
  extractUrlAndDisplay,
  formatFileSize,
  formatRelativeTime,
  generateId,
  getPlatformName,
  hash31,
  isUnderFolder,
  openExternalUrl,
  parseLocalDay,
  secureRandomPassword,
  sleep,
  unescapeYamlText,
  yamlEscapeQuoted,
  yamlScalarOf,
  yieldToMainThread,
} from '../src/core/utils';
import { notice } from '../src/core/notice';

const g = globalThis as unknown as Record<string, unknown>;

afterEach(() => {
  vi.useRealTimers();
  delete g.window;
  delete g.navigator;
});

describe('YAML 标量', () => {
  it('先转义反斜杠再转义引号，换行折成空格', () => {
    expect(escapeYamlText('a\\b"c\r\nd')).toBe('a\\\\b\\"c d');
    expect(escapeYamlText(null as unknown as string)).toBe('');
  });

  it('恒包裹形态连非字符串也安全转文本', () => {
    expect(yamlEscapeQuoted('x"y')).toBe('"x\\"y"');
    expect(yamlEscapeQuoted(42)).toBe('"42"');
    expect(yamlEscapeQuoted(null)).toBe('""');
  });

  it('条件包裹：特殊字符/空格才加引号，换行先单行化', () => {
    expect(yamlScalarOf('plain')).toBe('plain');
    expect(yamlScalarOf('a b')).toBe('"a b"');
    expect(yamlScalarOf('a: b')).toBe('"a: b"');
    expect(yamlScalarOf('a\n  b')).toBe('"a b"');
  });

  it('反转义只还原写侧两种序列，未知序列原样保留', () => {
    expect(unescapeYamlText('a\\\\b\\"c\\n')).toBe('a\\b"c\\n');
  });
});

describe('字符串与格式', () => {
  it('escapeHtml 转义五个字符', () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });

  it('generateId 带前缀与时间戳', () => {
    expect(generateId('note')).toMatch(/^note-\d+-[a-z0-9]{1,6}$/);
    expect(generateId()).toMatch(/^item-/);
  });

  it('extractUrlAndDisplay 解析 markdown 链接、裸 URL 与纯文本', () => {
    expect(extractUrlAndDisplay('[标题](https://a.com/x)')).toEqual({
      url: 'https://a.com/x',
      display: '标题',
    });
    expect(extractUrlAndDisplay('看这个 https://a.com/x')).toEqual({
      url: 'https://a.com/x',
      display: '看这个',
    });
    expect(extractUrlAndDisplay('https://a.com/x')).toEqual({
      url: 'https://a.com/x',
      display: 'https://a.com/x',
    });
    expect(extractUrlAndDisplay('纯文本')).toEqual({ url: null, display: '纯文本' });
  });

  it('formatFileSize 空值返回 null，K/M 分档', () => {
    expect(formatFileSize(0)).toBeNull();
    expect(formatFileSize(null)).toBeNull();
    expect(formatFileSize(512)).toBe('1K');
    expect(formatFileSize(1024)).toBe('1K');
    expect(formatFileSize(1024 * 1024)).toBe('1.00M');
    expect(formatFileSize(1536 * 1024)).toBe('1.50M');
  });

  it('cmpZh 空值安全且能排序', () => {
    expect(cmpZh('', '')).toBe(0);
    expect(cmpZh('a', '')).toBeGreaterThan(0);
    expect(['b', 'a'].sort(cmpZh)).toEqual(['a', 'b']);
  });

  it('hash31 稳定且无符号', () => {
    expect(hash31('abc')).toBe(hash31('abc'));
    expect(hash31('abc')).not.toBe(hash31('abd'));
    expect(hash31('')).toBe(0);
    expect(hash31('long string')).toBeGreaterThanOrEqual(0);
  });
});

describe('日期与路径', () => {
  it('parseLocalDay 按本地日解析，非法返回 null', () => {
    expect(parseLocalDay('2026-12-14')).toBe(new Date(2026, 11, 14).getTime());
    expect(parseLocalDay('2026-1-2 10:00')).toBe(new Date(2026, 0, 2).getTime());
    expect(parseLocalDay('2026-13-1')).toBeNull();
    expect(parseLocalDay('2026-12-32')).toBeNull();
    expect(parseLocalDay('')).toBeNull();
    expect(parseLocalDay(null)).toBeNull();
  });

  it('isUnderFolder 认目录本身与子路径，不认同前缀', () => {
    expect(isUnderFolder('a', 'a')).toBe(true);
    expect(isUnderFolder('a', 'a/b')).toBe(true);
    expect(isUnderFolder('a/', 'a/b')).toBe(true);
    expect(isUnderFolder('a', 'ab')).toBe(false);
    expect(isUnderFolder('', 'a')).toBe(false);
    expect(isUnderFolder('  ', 'a')).toBe(false);
  });

  it('formatRelativeTime 覆盖未来、刚刚、今天、昨天、今年、跨年', () => {
    const now = new Date('2026-12-14T12:00:00+08:00');
    expect(formatRelativeTime('2026-12-15T10:00:00+08:00', now)).toMatch(/^2026-12-15/);
    expect(formatRelativeTime(new Date('2026-12-14T11:59:30+08:00'), now)).toContain('刚刚');
    expect(formatRelativeTime('2026-12-14T09:00:00+08:00', now)).toMatch(/小时前|分钟前/);
    expect(formatRelativeTime('2026-12-13T08:00:00+08:00', now)).toMatch(/昨天/);
    expect(formatRelativeTime('2026-12-12', now)).toMatch(/前天/);
    expect(formatRelativeTime('2026-03-01T08:00:00+08:00', now)).toMatch(/^03-01/);
    expect(formatRelativeTime('2025-03-01T08:00:00+08:00', now)).toMatch(/^2025-03-01/);
  });
});

describe('字节、防抖与让出主线程', () => {
  it('bytesEqual 长度与逐字节比较', () => {
    expect(bytesEqual([1, 2], [1, 2])).toBe(true);
    expect(bytesEqual([1, 2], [1, 3])).toBe(false);
    expect(bytesEqual([1], [1, 2])).toBe(false);
    expect(bytesEqual([], [])).toBe(true);
  });

  it('debounce 尾触、cancel 生效', () => {
    vi.useFakeTimers();
    g.window = {
      setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
      clearTimeout: (id: number) => clearTimeout(id),
    };
    const fn = vi.fn();
    const d = debounce(fn, 100);
    d();
    d();
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledOnce();
    d();
    d.cancel();
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('yieldToMainThread 无 window 直接 resolve', async () => {
    await expect(yieldToMainThread()).resolves.toBeUndefined();
  });

  it('yieldToMainThread 优先 requestIdleCallback', async () => {
    const idle = vi.fn((cb: () => void) => {
      cb();
      return 1;
    });
    g.window = { requestIdleCallback: idle };
    await yieldToMainThread(50);
    expect(idle).toHaveBeenCalledWith(expect.any(Function), { timeout: 50 });
  });

  it('yieldToMainThread 无 idle 时退回 setTimeout', async () => {
    vi.useFakeTimers();
    g.window = { setTimeout: (cb: () => void) => setTimeout(cb, 0) };
    const p = yieldToMainThread();
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBeUndefined();
  });

  it('sleep 按毫秒 resolve', async () => {
    vi.useFakeTimers();
    g.window = { setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms) };
    let done = false;
    const p = sleep(20).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(20);
    await p;
    expect(done).toBe(true);
  });
});

describe('安全随机与剪贴板', () => {
  it('secureRandomPassword 长度与字符集', () => {
    const pwd = secureRandomPassword(16, 'abc');
    expect(pwd).toHaveLength(16);
    expect(pwd).toMatch(/^[abc]+$/);
    expect(secureRandomPassword(0, 'abc')).toBe('');
    expect(secureRandomPassword(4, '')).toBe('');
  });

  it('复制后 60s 自动清空，cancel 可取消', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    g.navigator = { clipboard: { writeText } };
    g.window = {
      setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
      clearTimeout: (id: number) => clearTimeout(id),
    };

    await copySensitiveText('secret');
    expect(writeText).toHaveBeenCalledWith('secret');
    vi.advanceTimersByTime(60_000);
    expect(writeText).toHaveBeenLastCalledWith('');

    writeText.mockClear();
    armClipboardClear();
    cancelClipboardClear();
    vi.advanceTimersByTime(60_000);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('剪贴板不可用时 copySensitiveText reject', async () => {
    g.navigator = {};
    await expect(copySensitiveText('x')).rejects.toBeInstanceOf(Error);
  });
});

describe('外部链接兜底链', () => {
  it('app.openUrl 成功即结束', () => {
    const openUrl = vi.fn();
    openExternalUrl({ openUrl }, 'https://a.com');
    expect(openUrl).toHaveBeenCalledWith('https://a.com');
  });

  it('openUrl 同步抛错落 electron', () => {
    const openExternal = vi.fn();
    g.window = { require: () => ({ shell: { openExternal } }) };
    openExternalUrl(
      {
        openUrl: () => {
          throw new Error('no');
        },
      },
      'https://a.com'
    );
    expect(openExternal).toHaveBeenCalledWith('https://a.com');
  });

  it('openUrl 异步 reject 也落 electron', async () => {
    const openExternal = vi.fn();
    g.window = { require: () => ({ shell: { openExternal } }) };
    openExternalUrl({ openUrl: () => Promise.reject(new Error('no')) }, 'https://a.com');
    await Promise.resolve();
    expect(openExternal).toHaveBeenCalledWith('https://a.com');
  });

  it('无 electron 落 window.open；window.open 也失败则提示', () => {
    const open = vi.fn(() => null);
    g.window = { open };
    openExternalUrl(
      {
        openUrl: () => {
          throw new Error('no');
        },
      },
      'https://a.com'
    );
    expect(open).toHaveBeenCalledWith('https://a.com', '_blank');
    expect(notice).toHaveBeenCalled();
  });

  it('electron.openExternal 异步 reject 继续落 window.open', async () => {
    const open = vi.fn(() => ({}));
    g.window = {
      require: () => ({ shell: { openExternal: () => Promise.reject(new Error('no')) } }),
      open,
    };
    openExternalUrl(
      {
        openUrl: () => {
          throw new Error('no');
        },
      },
      'https://a.com'
    );
    await Promise.resolve();
    expect(open).toHaveBeenCalled();
  });
});

describe('平台名', () => {
  it('默认映射按 host 精确/后缀匹配', () => {
    expect(getPlatformName('https://zhihu.com/x')).toBe('知乎');
    expect(getPlatformName('https://www.zhihu.com/x')).toBe('知乎');
    expect(getPlatformName('https://daily.zhihu.com/x')).toBe('知乎日报');
    expect(getPlatformName('https://unknown.com')).toBeNull();
    expect(getPlatformName('')).toBeNull();
    expect(getPlatformName(null)).toBeNull();
    expect(getPlatformName('not a url')).toBeNull();
  });

  it('自定义映射支持 keyword', () => {
    expect(getPlatformName('https://a.example.com', [{ keyword: 'example', name: '示例' }])).toBe(
      '示例'
    );
  });
});