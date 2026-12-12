/**
 * 队列 / 回收站的卡片类型标签（2026-12-13）。
 *
 * 创建面板手搓的卡（manual: / media: / occl:）没有原文出处，不能跟划线卡一样
 * 标「划线」——三张卡并排时观众会以为它们都来自 Reader 划线。
 */
import { describe, expect, it } from 'vitest';
import { cardHtml, trashPageHtml } from '../src/review/render';
import type { ReviewCard, ReviewItem } from '../src/review/data';
import type { TrashEntry } from '../src/review/trash';

const NOW = Date.parse('2026-12-13T04:00:00.000Z');

function item(card: ReviewCard): ReviewItem {
  return {
    id: card.key,
    filePath: card.key,
    name: card.displayTitle || card.bookTitle,
    kind: 'card',
    card,
    reviewStart: '2026-12-01T00:00:00.000Z',
    stage: 0,
    phase: 'ladder',
    stability: 1,
    difficulty: 5,
    reviewHistory: [],
    totalReviews: 0,
    averageConfidence: 0,
    nextReviewDate: '2026-12-13T03:59:00.000Z',
    lastReviewed: null,
    lastDifficulty: null,
    completed: false,
  };
}

const highlight: ReviewCard = {
  key: 'reader:b1:h1',
  bookTitle: '围城',
  chapterTitle: '序',
  text: '在这本书里，我想写现代中国某一部分社会。',
};

const manual: ReviewCard = {
  key: 'manual:abcd1234',
  bookTitle: '手动创建',
  displayTitle: '光速有多快？',
  text: '光速约每秒 30 万公里，绕地球一圈约 7.5 圈。',
};

describe('队列卡片类型标签', () => {
  it('划线卡照旧标「划线」', () => {
    expect(cardHtml(item(highlight), { now: NOW })).toContain('>划线<');
  });

  it('创建面板的卡标「手动」，不混成划线', () => {
    const html = cardHtml(item(manual), { now: NOW });
    expect(html).toContain('>手动<');
    expect(html).not.toContain('>划线<');
  });
});

describe('回收站类型标签', () => {
  const entry = (card: ReviewCard): TrashEntry => ({
    key: card.key,
    id: card.key,
    at: NOW,
    kind: 'card',
    title: card.bookTitle,
    item: item(card),
  });

  it('手动卡在回收站也标「手动」', () => {
    const html = trashPageHtml([entry(manual)], { now: NOW });
    expect(html).toContain('>手动<');
    expect(html).not.toContain('>划线<');
  });
});
