import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuestionGenerator } from '../src/review/quiz-core/generator';
import { setLocale } from '../src/i18n/strings';
import type { AIService } from '../src/core/ai';

const gen = new QuestionGenerator();

afterEach(() => {
  setLocale('zh');
});

function aiReturning(payload: unknown): AIService {
  return { json: vi.fn(async () => JSON.stringify(payload)) } as unknown as AIService;
}

const validQ = {
  question: '问题？',
  options: ['A', 'B', 'C', 'D'],
  correctIndices: [0],
  explain: '解析',
};

describe('buildPrompt', () => {
  it('中文提示词包含截断内容、数量与难度', () => {
    const p = gen.buildPrompt('x'.repeat(4000), false, 5, 'hard');
    expect(p).toContain('根据以下笔记内容');
    expect(p).toContain('请生成恰好 5 道题目');
    expect(p).toContain('高难度题目');
    expect(p).toContain('x'.repeat(3000));
    expect(p).not.toContain('x'.repeat(3001));
  });

  it('多选开启时改题型说明，random 不加难度提示', () => {
    const p = gen.buildPrompt('note', true, 0, 'random');
    expect(p).toContain('单选题固定占一半');
    expect(p).toContain('建议 3~6 道');
    expect(p).not.toContain('请生成基础概念题');
  });

  it('英文提示词走英文模板', () => {
    setLocale('en');
    const p = gen.buildPrompt('note', true, 2, 'medium');
    expect(p).toContain('Based on the note below');
    expect(p).toContain('Generate exactly 2 questions');
    expect(p).toContain('medium-difficulty');
    expect(p).toContain('single choice makes up exactly half');
  });

  /* 2026-12-24 打乱选项顺序默认开：解析里按字母/位次指选项会和新顺序对不上 */
  it('中英提示词都要求解析不按字母/位次指选项', () => {
    const zh = gen.buildPrompt('笔记', false, 0, 'random');
    expect(zh).toContain('不要用 A/B/C/D 或「第几项」指代选项');
    const zhBatch = gen.buildBatchPrompt([{ id: 'a.md', content: '正文' }], false, 0, 'random');
    expect(zhBatch).toContain('不要用 A/B/C/D 或「第几项」指代选项');
    setLocale('en');
    const en = gen.buildPrompt('note', false, 0, 'random');
    expect(en).toContain('Never refer to an option by its letter or position');
    const enBatch = gen.buildBatchPrompt([{ id: 'n.md', content: 'c' }], false, 0, 'random');
    expect(enBatch).toContain('never refer to an option by letter or position');
  });
});

describe('buildBatchPrompt', () => {
  it('中文批量提示词逐篇截断，并带上笔记 ID', () => {
    const p = gen.buildBatchPrompt(
      [
        { id: 'a.md', content: 'a'.repeat(2500) },
        { id: 'b.md', content: 'b' },
      ],
      false,
      3,
      'easy'
    );
    expect(p).toContain('笔记ID:a.md');
    expect(p).toContain('笔记ID:b.md');
    expect(p).toContain('每篇生成恰好 3 道');
    expect(p).toContain('难度较低');
    expect(p).toContain('a'.repeat(2000));
    expect(p).not.toContain('a'.repeat(2001));
  });

  it('英文批量模板与 3~6 默认数量', () => {
    setLocale('en');
    const p = gen.buildBatchPrompt([{ id: 'n.md', content: 'c' }], false, 0, 'hard');
    expect(p).toContain('For each note below');
    expect(p).toContain('3-6 per note');
    expect(p).toContain('Note ID: n.md');
  });
});

describe('extractJSON', () => {
  it('优先取 fenced json', () => {
    expect(gen.extractJSON('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('其次整段 JSON', () => {
    expect(gen.extractJSON('{"a":2}')).toEqual({ a: 2 });
  });

  it('再次截取第一个 { 到最后一个 }', () => {
    expect(gen.extractJSON('前言 {"a":3} 后话')).toEqual({ a: 3 });
  });

  it('完全无 JSON 抛错', () => {
    expect(() => gen.extractJSON('没有')).toThrow();
    expect(() => gen.extractJSON('{坏}')).toThrow();
  });
});

describe('generate', () => {
  it('合法返回题目数组', async () => {
    await expect(gen.generate('note', aiReturning({ questions: [validQ] }), false, 1, 'easy')).resolves.toEqual([
      validQ,
    ]);
  });

  it('非对象 / 空题目 / 坏形状 / 坏选项 / 坏索引都抛错', async () => {
    const cases: unknown[] = [
      null,
      {},
      { questions: [] },
      { questions: [null] },
      { questions: [{ question: '', options: ['A', 'B', 'C', 'D'], correctIndices: [0] }] },
      { questions: [{ question: 'q', options: ['A', 'B', 'C'], correctIndices: [0] }] },
      { questions: [{ question: 'q', options: ['A', 'B', 'C', 4], correctIndices: [0] }] },
      { questions: [{ question: 'q', options: ['A', 'B', 'C', 'D'], correctIndices: [] }] },
      { questions: [{ question: 'q', options: ['A', 'B', 'C', 'D'], correctIndices: [4] }] },
      { questions: [{ question: 'q', options: ['A', 'B', 'C', 'D'], correctIndices: [1.2] }] },
    ];
    for (const payload of cases) {
      await expect(gen.generate('note', aiReturning(payload), false, 1, 'easy')).rejects.toBeInstanceOf(Error);
    }
  });
});

describe('generateBatch', () => {
  it('键归一：去空白、去「笔记ID:」前缀、丢弃未知键', async () => {
    const out = await gen.generateBatch(
      [
        { id: 'a.md', content: 'a' },
        { id: 'b.md', content: 'b' },
      ],
      aiReturning({
        ' 笔记ID:a.md ': [validQ],
        'b.md': [validQ],
        'noteId1': [validQ],
        'c.md': [validQ],
      }),
      false,
      1,
      'easy'
    );
    expect(Object.keys(out).sort()).toEqual(['a.md', 'b.md']);
  });

  it('坏题丢弃；越界索引剔除后仍有有效索引则保留', async () => {
    const out = await gen.generateBatch(
      [{ id: 'a.md', content: 'a' }],
      aiReturning({
        'a.md': [
          validQ,
          { ...validQ, options: ['A', 'B', 'C'] },
          { ...validQ, correctIndices: [9] },
          { ...validQ, correctIndices: [9, 2] },
          { ...validQ, correctIndices: [] },
        ],
      }),
      false,
      1,
      'easy'
    );
    expect(out['a.md']).toHaveLength(2);
    expect(out['a.md'][0]).toEqual(validQ);
    expect(out['a.md'][1].correctIndices).toEqual([2]);
  });

  it('整个返回不是对象时抛错', async () => {
    await expect(
      gen.generateBatch([{ id: 'a.md', content: 'a' }], aiReturning([validQ]), false, 1, 'easy')
    ).rejects.toBeInstanceOf(Error);
  });
});