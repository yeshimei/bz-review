import { describe, expect, it } from 'vitest';
import {
  hasRerankNamed,
  isQwen3Embedding8b,
  parseModelList,
  parseOllamaTags,
  pickEmbeddingModels,
  pickRerankModels,
} from '../src/core/ai-models';
import type { AIProviderDescriptor } from '../src/core/ai';

const ollama = { id: 'ollama' } as AIProviderDescriptor;
const openai = { id: 'openai' } as AIProviderDescriptor;

describe('parseModelList', () => {
  it('OpenAI 兼容 data[].id 主格式', () => {
    expect(parseModelList(openai, { data: [{ id: 'gpt-a' }, { id: 'gpt-b' }] })).toEqual([
      'gpt-a',
      'gpt-b',
    ]);
  });

  it('OpenAI 兼容 data.models[].name 少数格式', () => {
    expect(parseModelList(openai, { models: [{ name: 'm1' }, { name: 'm2' }] })).toEqual([
      'm1',
      'm2',
    ]);
  });

  it('跳过畸形项与空 id', () => {
    expect(parseModelList(openai, { data: [{ id: 'ok' }, {}, { id: '' }, 'x'] })).toEqual(['ok']);
  });

  it('Ollama models[].name', () => {
    expect(parseModelList(ollama, { models: [{ name: 'qwen3:8b' }] })).toEqual(['qwen3:8b']);
  });

  it('没有可用模型 / 非对象都抛错', () => {
    expect(() => parseModelList(openai, { data: [] })).toThrow();
    expect(() => parseModelList(openai, null)).toThrow();
    expect(() => parseModelList(ollama, { models: [] })).toThrow();
  });
});

describe('parseOllamaTags', () => {
  it('解析能力、参数量与向量维度', () => {
    expect(
      parseOllamaTags({
        models: [
          {
            name: 'qwen3-embedding:8b',
            capabilities: ['embedding', 1, 'tools'],
            details: { parameter_size: '8B', embedding_length: 4096 },
          },
          { name: 'chat', details: {} },
          { name: '', capabilities: [] },
          {},
        ],
      })
    ).toEqual([
      {
        id: 'qwen3-embedding:8b',
        capabilities: ['embedding', 'tools'],
        detail: '8B，4096 维',
      },
      { id: 'chat', capabilities: [], detail: 'Ollama' },
    ]);
  });

  it('非对象或 models 非数组返回空', () => {
    expect(parseOllamaTags(null)).toEqual([]);
    expect(parseOllamaTags({ models: {} })).toEqual([]);
  });
});

describe('pickEmbeddingModels', () => {
  it('有 capabilities 时只留 embedding 模型', () => {
    const out = pickEmbeddingModels({
      models: [
        { name: 'embed', capabilities: ['embedding'] },
        { name: 'chat', capabilities: ['completion'] },
      ],
    });
    expect(out).toEqual([{ id: 'embed', detail: 'Ollama' }]);
  });

  it('旧版服务没有 capabilities 时全量返回', () => {
    const out = pickEmbeddingModels({ models: [{ name: 'a' }, { name: 'b' }] });
    expect(out.map((m) => m.id)).toEqual(['a', 'b']);
  });
});

describe('isQwen3Embedding8b', () => {
  it('认常见命名变体，不认 4b / 8b 以外的模型', () => {
    expect(isQwen3Embedding8b('qwen3-embedding:8b')).toBe(true);
    expect(isQwen3Embedding8b('qwen3_embedding_8b')).toBe(true);
    expect(isQwen3Embedding8b('Qwen3-Embedding-8B')).toBe(true);
    expect(isQwen3Embedding8b('qwen3-embedding:4b')).toBe(false);
    expect(isQwen3Embedding8b('qwen3:8b')).toBe(false);
    expect(isQwen3Embedding8b(null)).toBe(false);
  });
});

describe('重排模型', () => {
  it('hasRerankNamed 识别名字里的 rerank', () => {
    expect(hasRerankNamed([{ id: 'bge-rerank' }])).toBe(true);
    expect(hasRerankNamed([{ id: 'qwen3' }])).toBe(false);
  });

  it('pickRerankModels 优先 rerank，找不到则全量', () => {
    const tagged = {
      models: [
        { name: 'chat' },
        { name: 'bge-rerank-v2', details: { parameter_size: '1B' } },
      ],
    };
    expect(pickRerankModels(tagged).map((m) => m.id)).toEqual(['bge-rerank-v2']);
    expect(pickRerankModels({ models: [{ name: 'chat' }, { name: 'embed' }] })).toHaveLength(2);
  });
});