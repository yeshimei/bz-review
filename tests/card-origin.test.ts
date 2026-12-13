import { describe, expect, it } from 'vitest';
import { displayNameOf, openLinkOf, originOfCard, pdfPageOf } from '../src/review/card-origin';

describe('originOfCard', () => {
  it('书内划线：书名 · 章节，走 reader 协议', () => {
    const view = originOfCard({
      key: 'reader:deep:1',
      bookTitle: '深度工作',
      chapterTitle: '第 3 章 专注的力量',
      backlink: 'obsidian://bz-reader?book=deep&id=1',
    });
    expect(view).toEqual({
      label: '深度工作 · 第 3 章 专注的力量',
      href: 'obsidian://bz-reader?book=deep&id=1',
      kind: 'reader',
    });
  });

  it('笔记选段：显示笔记名，不带 .md', () => {
    const view = originOfCard({
      key: 'note:abc',
      text: 'x',
      sourceNote: { path: '笔记/读书笔记.md', from: 10, to: 20 },
      backlink: `obsidian://open?path=${encodeURIComponent('笔记/读书笔记.md')}`,
    });
    expect(view?.label).toBe('读书笔记');
    expect(view?.kind).toBe('file');
  });

  it('PDF：文件名 + 页码', () => {
    const path = 'pdfs/注意力残留.pdf';
    const view = originOfCard({
      key: 'ext:pdf',
      text: 'x',
      backlink: `obsidian://open?path=${encodeURIComponent(path)}#page=7`,
    });
    expect(view?.label).toBe('注意力残留.pdf · 第 7 页');
  });

  it('外链：有 sourceLabel 用标签，没有就用站点名', () => {
    expect(originOfCard({ key: 'manual:a', text: 'x', backlink: 'https://sspai.com/post/1', sourceLabel: '少数派' })?.label)
      .toBe('少数派');
    expect(originOfCard({ key: 'manual:b', text: 'x', backlink: 'https://www.example.com/a/1' })?.label)
      .toBe('example.com');
  });

  it('手动卡没有来源；只有标签没有链接也不算入口', () => {
    expect(originOfCard({ key: 'manual:c', bookTitle: '手动创建', text: 'x' })).toBeNull();
    expect(originOfCard({ key: 'manual:d', text: 'x', sourceLabel: '少数派' })).toBeNull();
  });
});

describe('链接解析', () => {
  it('obsidian://open 取出 path；编码过的中文标题解回原文', () => {
    const parsed = openLinkOf(`obsidian://open?path=${encodeURIComponent('书/第三章.md')}#%E6%A0%87%E9%A2%98`);
    expect(parsed?.path).toBe('书/第三章.md');
    /* 交给 openLinkText 的必须是标题原文：%E6%A0%87%E9%A2%98 按字面找标题找不到（真机复现） */
    expect(parsed?.link).toBe('书/第三章.md#标题');
  });

  it('已经是原文的标题原样保留；PDF 页码不动', () => {
    const raw = openLinkOf(`obsidian://open?path=${encodeURIComponent('笔记/来源.md')}#第 3 节`);
    expect(raw?.link).toBe('笔记/来源.md#第 3 节');
    const pdf = openLinkOf(`obsidian://open?path=${encodeURIComponent('pdfs/论文.pdf')}#page=7`);
    expect(pdf?.link).toBe('pdfs/论文.pdf#page=7');
    expect(pdfPageOf(pdf?.link ?? '')).toBe(7);
  });

  it('标题里带裸 % 解不开时原样保留，不抛错', () => {
    const parsed = openLinkOf(`obsidian://open?path=${encodeURIComponent('笔记/进度.md')}#完成 100%`);
    expect(parsed?.link).toBe('笔记/进度.md#完成 100%');
  });

  it('不是 obsidian://open 的串不解析', () => {
    expect(openLinkOf('obsidian://bz-reader?book=1')).toBeNull();
    expect(openLinkOf('https://example.com')).toBeNull();
  });

  it('页码只认正整数', () => {
    expect(pdfPageOf('x.pdf#page=7')).toBe(7);
    expect(pdfPageOf('x.pdf#page=0')).toBeNull();
    expect(pdfPageOf('x.pdf')).toBeNull();
  });

  it('显示名：笔记去扩展名，PDF 保留', () => {
    expect(displayNameOf('a/b/笔记.md')).toBe('笔记');
    expect(displayNameOf('a/b/论文.PDF')).toBe('论文.PDF');
  });
});
