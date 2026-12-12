/**
 * 卡片列表短标题（2026-11-20）：同章十几张卡要分得清谁是谁。
 * 抽认卡取问句、做题卡取回填的题干、全文回忆取全文截断；长文本统一收口。
 */
import { describe, expect, it } from 'vitest';
import { cardTitleOf } from '../src/review/card-title';
import type { ReviewCard } from '../src/review/data';

function card(patch: Partial<ReviewCard> = {}): ReviewCard {
  return { key: 'reader:b1:h1', bookTitle: '围城', chapterTitle: '第一章', text: '婚姻是一座城', ...patch };
}

describe('cardTitleOf：按方式取短标题', () => {
  it('抽认卡用问句，不用书名·章节', () => {
    expect(cardTitleOf(card({ mode: 'flashcard', qa: { q: '方鸿渐是谁？', a: '主角', at: 1 } }))).toBe('方鸿渐是谁？');
  });

  it('做题卡用回填的第一题题干（题目在独立题库、卡上只读 displayTitle）', () => {
    expect(cardTitleOf(card({ mode: 'quiz', displayTitle: '关于孙柔嘉，正确的是？' }))).toBe('关于孙柔嘉，正确的是？');
  });

  it('全文回忆用全文截断，不带书名·章节', () => {
    const long = '城外的人想进去'.repeat(10);
    const got = cardTitleOf(card({ mode: 'plain', text: long }));
    expect(got).not.toContain('围城');
    expect(got.length).toBeLessThanOrEqual(41);
    expect(got.endsWith('…')).toBe(true);
  });

  it('长问句截断并补省略号，压掉多余空白', () => {
    const q = '这是一句很长很长的问句'.repeat(5);
    const got = cardTitleOf(card({ mode: 'flashcard', qa: { q, a: 'x', at: 1 } }));
    expect(got.length).toBeLessThanOrEqual(41);
    expect(got.endsWith('…')).toBe(true);
    expect(got).not.toContain('  ');
  });

  it('标题放宽到 40 字：三十来字的标题完整显示，不再被砍成 22 字', () => {
    const title = '关于孙柔嘉与方鸿渐的婚姻观，下列哪一项最符合作者的原意？';
    expect(title.length).toBeGreaterThan(22);
    expect(cardTitleOf(card({ mode: 'quiz', displayTitle: title }))).toBe(title);
  });

  it('老卡（无 qa / 无 displayTitle）回落到书名·章节', () => {
    expect(cardTitleOf(card())).toBe('围城 · 第一章');
  });

  it('抽认卡没写问句时用正文首句，不显示占位书名「手动创建」', () => {
    const got = cardTitleOf(
      card({
        key: 'manual:abcd1234',
        bookTitle: '手动创建',
        chapterTitle: '',
        mode: 'flashcard',
        text: '光速约每秒 30 万公里，绕地球一圈约 7.5 圈。',
      })
    );
    expect(got).toBe('光速约每秒 30 万公里，绕地球一圈约 7.5 圈');
    expect(got).not.toContain('手动创建');
  });

  it('缺书名时回落全文截断', () => {
    expect(cardTitleOf(card({ bookTitle: '', chapterTitle: '' }))).toBe('婚姻是一座城');
  });

  it('显式标题优先于问句：手改过的标题不被内容派生覆盖', () => {
    const got = cardTitleOf(
      card({
        mode: 'flashcard',
        qa: { q: '方鸿渐是谁？', a: '主角', at: 1 },
        displayTitle: '我自己起的短标题',
      })
    );
    expect(got).toBe('我自己起的短标题');
  });

  it('媒体卡先取正面提示', () => {
    const got = cardTitleOf(
      card({
        mode: 'media',
        text: '',
        frontHint: '这张图里画了什么',
        media: { images: ['attachments/castle-sunset.jpg'] },
      })
    );
    expect(got).toBe('这张图里画了什么');
  });

  it('媒体卡退回图片文件名（去扩展名、连字符换空格）', () => {
    const got = cardTitleOf(
      card({
        mode: 'media',
        text: '',
        media: { images: ['attachments/castle-sunset.jpg'] },
      })
    );
    expect(got).toBe('castle sunset');
  });

  it('图片遮挡卡退回遮挡图文件名', () => {
    const got = cardTitleOf(
      card({
        mode: 'occlusion',
        text: '',
        occlusion: { image: 'attachments/relativity.png', regions: [] },
      })
    );
    expect(got).toBe('relativity');
  });

  it('首句关键词：只取第一个句子并去掉引用符号与句末标点（2026-12-12 清单第 8 行）', () => {
    const got = cardTitleOf(card({ mode: 'plain', text: '> 婚姻是一座围城。城外的人想进去，城里的人想出来。' }));
    expect(got).toBe('婚姻是一座围城');
  });

  it('长首句仍按 40 字收口', () => {
    const long = '婚姻是一座围城'.repeat(10) + '。城外的人想进去。';
    const got = cardTitleOf(card({ mode: 'plain', text: long }));
    expect(got.length).toBeLessThanOrEqual(41);
    expect(got.endsWith('…')).toBe(true);
  });
});
