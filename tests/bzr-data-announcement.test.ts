import { describe, expect, it } from 'vitest';
import { parseBzrAnnouncement, parseQqGroup, resolveAnnouncement } from '../src/review/ui/bzr-data';

describe('公告解析（规格见 announcement-spec.md 第 1/8 节）', () => {
  it('文字 / 图片 / 链接 / 视频块保留；http 图片、非 https 链接丢掉', () => {
    const a = parseBzrAnnouncement({
      id: 'ann-1',
      blocks: [
        { type: 'text', text: { zh: '你好', en: 'Hi' } },
        { type: 'image', src: 'https://cdn.example.com/a.png' },
        { type: 'image', src: 'http://cdn.example.com/a.png' },
        { type: 'link', text: { zh: '看这里', en: 'Here' }, href: 'https://example.com/x' },
        { type: 'link', text: { zh: '坏链', en: 'Bad' }, href: 'javascript:alert(1)' },
        { type: 'video', href: 'https://cdn.example.com/a.mp4' },
      ],
    });
    expect(a).not.toBeNull();
    expect(a!.blocks.map((b) => b.type)).toEqual(['text', 'image', 'link', 'video']);
  });

  it('标题 / 摘要至少写一种语言；只写中文时 en 归一为空串', () => {
    const a = parseBzrAnnouncement({
      id: 'ann-title',
      title: { zh: '标题', en: 'Title' },
      summary: { zh: '只有中文' },
      blocks: [{ type: 'text', text: { zh: '你好', en: 'Hi' } }],
    });
    expect(a?.title).toEqual({ zh: '标题', en: 'Title' });
    expect(a?.summary).toEqual({ zh: '只有中文', en: '' });

    const noTitle = parseBzrAnnouncement({
      id: 'ann-old',
      blocks: [{ type: 'text', text: { zh: '老公告', en: 'Old' } }],
    });
    expect(noTitle?.title).toBeUndefined();
    expect(noTitle?.summary).toBeUndefined();
    expect(noTitle?.blocks).toHaveLength(1);
  });

  it('id 缺 / 大写 / 空格 / 超长都作废；trim 后合规', () => {
    expect(parseBzrAnnouncement({ blocks: [{ type: 'text', text: { zh: 'x' } }] })).toBeNull();
    expect(parseBzrAnnouncement({ id: 'Ann-X', blocks: [{ type: 'text', text: { zh: 'x' } }] })).toBeNull();
    expect(parseBzrAnnouncement({ id: 'ann x', blocks: [{ type: 'text', text: { zh: 'x' } }] })).toBeNull();
    const ok = parseBzrAnnouncement({
      id: '  ok-id_1.0  ',
      blocks: [{ type: 'text', text: { zh: 'x' } }],
    });
    expect(ok?.id).toBe('ok-id_1.0');
  });

  it('resolve：档位 / 语言 / 时间窗过滤；选文缺英文回退中文', () => {
    const a = parseBzrAnnouncement({
      id: 'ann-resolve',
      tiers: ['pro', 'sponsor'],
      langs: ['zh'],
      blocks: [{ type: 'text', text: { zh: '中文正文' } }],
    })!;
    const base = { now: new Date('2027-01-01T12:00:00+08:00'), plugin: 'bz-review' };
    expect(resolveAnnouncement(a, { ...base, tier: 'basic', locale: 'zh-CN' })).toBeNull();
    expect(resolveAnnouncement(a, { ...base, tier: 'pro', locale: 'en-US' })).toBeNull();
    const res = resolveAnnouncement(a, { ...base, tier: 'sponsor', locale: 'zh-CN' });
    expect(res).toEqual({
      id: 'ann-resolve',
      lang: 'zh',
      title: null,
      summary: null,
      blocks: [{ type: 'text', text: '中文正文' }],
    });
  });

  it('群号只收 5–12 位数字', () => {
    expect(parseQqGroup('12345678')).toBe('12345678');
    expect(parseQqGroup('1234')).toBe('');
    expect(parseQqGroup('abc12345')).toBe('');
  });
});
