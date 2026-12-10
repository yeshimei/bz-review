import { describe, expect, it } from 'vitest';
import { parseBzrData } from '../src/review/ui/bzr-data';

/** 最小合法远程文档：日志与购买/支持链接都是解析器的硬门槛 */
const withFeedback = (feedback: unknown) => parseBzrData({
  version: 1,
  updatedAt: '2026-12-10',
  changelog: [{ version: '1.6.0', date: '2026-12-10', added: [
    { domain: { zh: '阅读器', en: 'Reader' }, text: { zh: '占位', en: 'placeholder' } },
  ] }],
  links: { support: 'https://afdian.net/a/x', buy: 'https://wzyp.cn/shop/IFCEI5I3' },
  feedback,
});

const base = {
  summary: 's',
  title: 't',
  desc: '',
  href: '',
  submittedAt: '2026-12-10',
};

describe('反馈来源不再设限（2026-12-10）', () => {
  it('内置小红书与自定义渠道都能解析，显示名保留', () => {
    const d = withFeedback([
      { key: 'feature', items: [
        { id: 'xhs', source: 'xhs-comment', ...base },
        { id: 'dy', source: 'douyin-comment', sourceLabel: '抖音评论区', ...base },
      ] },
    ])!;
    const items = d.feedback!.find((g) => g.key === 'feature')!.items;
    expect(items.map((i) => i.id).sort()).toEqual(['dy', 'xhs']);
    expect(items.find((i) => i.id === 'dy')!.sourceLabel).toBe('抖音评论区');
  });

  it('代号带空格 / 中文 / 大写 / 尾连字符的一律丢掉', () => {
    const d = withFeedback([
      { key: 'bug', items: [
        { id: 'a', source: '抖音评论', ...base },
        { id: 'b', source: 'XHS-comment', ...base },
        { id: 'c', source: 'xhs comment', ...base },
        { id: 'd', source: 'xhs-', ...base },
      ] },
    ])!;
    expect(d.feedback!.find((g) => g.key === 'bug')!.items).toHaveLength(0);
  });
});
