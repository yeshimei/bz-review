/**
 * 管理器分组段（review/render.ts 的 managerGroupedSegments）
 *
 * 首屏分类布局与 AutoList 续画共用这一份段：牌组段按牌组名排序，组内按给定
 * sort（due / name / reviews）排序；filter 先生效再归组；没有归属的条目落「未分组」。
 * 这里钉住可见顺序与分组归属，不复述内部 Map 细节。
 */
import { describe, expect, it } from 'vitest';
import { managerGroupedSegments, managerViewHtml } from '../src/review/render';
import { localeTag, t } from '../src/i18n/strings';
import type { ReviewItem } from '../src/review/data';

function card(opts: {
  id: string;
  name: string;
  deck?: string;
  nextReviewDate?: string | null;
  totalReviews?: number;
}): ReviewItem {
  return {
    id: opts.id,
    filePath: `reader:book:${opts.id}`,
    name: opts.name,
    kind: 'card',
    card: { key: opts.id, bookTitle: opts.deck ?? '', text: `${opts.name} 原文` },
    nextReviewDate: opts.nextReviewDate ?? null,
    totalReviews: opts.totalReviews ?? 0,
    reviewHistory: [],
  } as unknown as ReviewItem;
}

const ITEMS = [
  card({ id: 'b1', name: '乙', deck: 'B', nextReviewDate: '2026-11-20T00:00:00.000Z', totalReviews: 10 }),
  card({ id: 'a1', name: '丙', deck: 'A', nextReviewDate: '2026-11-21T00:00:00.000Z' }),
  card({ id: 'b2', name: '甲', deck: 'B', nextReviewDate: '2026-11-19T00:00:00.000Z', totalReviews: 2 }),
  card({ id: 'u1', name: '丁' }),
];

describe('managerGroupedSegments：分组与排序', () => {
  it('其余牌组按牌组名 localeCompare 升序，「未分组」固定压到末尾；组内按到期时间排序', () => {
    const segs = managerGroupedSegments(ITEMS, { sort: 'due' });
    const decks = segs.map((s) => s.deck);
    const realDecks = decks.filter((d) => d !== t('deck.ungrouped'));
    expect(realDecks).toEqual([...realDecks].sort((a, b) => a.localeCompare(b, localeTag())));
    expect(decks[decks.length - 1]).toBe(t('deck.ungrouped'));

    const bSeg = segs.find((s) => s.deck === 'B')!;
    expect(bSeg.rows.map((r) => r.name)).toEqual(['甲', '乙']);
  });

  it('组内按名称排序时同组条目走名称 localeCompare', () => {
    const segs = managerGroupedSegments(ITEMS, { sort: 'name' });
    const bSeg = segs.find((s) => s.deck === 'B')!;
    expect(bSeg.rows.map((r) => r.name)).toEqual(['甲', '乙']);
  });

  it('组内按复习次数排序时多的在前，次数相同回落名称', () => {
    const segs = managerGroupedSegments(ITEMS, { sort: 'reviews' });
    const bSeg = segs.find((s) => s.deck === 'B')!;
    expect(bSeg.rows.map((r) => r.name)).toEqual(['乙', '甲']);
  });

  it('filter 先生效：只保留命中条目，未命中的牌组整段消失', () => {
    const segs = managerGroupedSegments(ITEMS, { filter: { query: '丙' } });
    expect(segs).toHaveLength(1);
    expect(segs[0].deck).toBe('A');
    expect(segs[0].rows.map((r) => r.name)).toEqual(['丙']);
  });

  it('未归组条目落「未分组」段', () => {
    const segs = managerGroupedSegments(ITEMS, {});
    const ungrouped = segs.find((s) => s.deck === t('deck.ungrouped'))!;
    expect(ungrouped.rows.map((r) => r.name)).toEqual(['丁']);
  });

  it('段顺序与首屏分类布局渲染顺序一致', () => {
    const segs = managerGroupedSegments(ITEMS, { sort: 'due' });
    const html = managerViewHtml(ITEMS, { now: Date.now(), sort: 'due' });

    const deckPositions = segs.map((s) => html.indexOf(s.deck));
    for (let i = 0; i < deckPositions.length; i++) {
      expect(deckPositions[i]).toBeGreaterThan(-1);
    }
    for (let i = 1; i < deckPositions.length; i++) {
      expect(deckPositions[i]).toBeGreaterThan(deckPositions[i - 1]);
    }
  });
});
