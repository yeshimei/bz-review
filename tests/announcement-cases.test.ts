import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseBzrAnnouncement, resolveAnnouncement } from '../src/review/ui/bzr-data';

/**
 * 六插件共用对照用例（tests/fixtures/announcement-cases.json，原样复制自
 * bz 主仓 docs/announcement-cases.json，期望值不可手改）。逐条驱动本仓库的
 * 解析 + 过滤函数，断言形状见 announcement-spec.md 第 8.1 节。
 */

type CaseTier = 'basic' | 'pro' | 'sponsor';

interface AnnouncementCase {
  name: string;
  now: string;
  plugin: string;
  tier: CaseTier;
  locale: string;
  announcement: unknown;
  expect: Record<string, unknown>;
}

const casesDoc = JSON.parse(
  readFileSync(new URL('./fixtures/announcement-cases.json', import.meta.url), 'utf8'),
) as { cases: AnnouncementCase[] };

describe(`公告对照用例（${casesDoc.cases.length} 条）`, () => {
  it.each(casesDoc.cases)('$name', (c) => {
    const parsed = parseBzrAnnouncement(c.announcement);
    if (!parsed) {
      expect(c.expect).toEqual({ parsed: false, show: false });
      return;
    }
    const res = resolveAnnouncement(parsed, {
      now: new Date(c.now),
      plugin: c.plugin,
      tier: c.tier,
      locale: c.locale,
    });
    expect(
      res ? { parsed: true, show: true, ...res } : { parsed: true, show: false },
    ).toEqual(c.expect);
  });
});
