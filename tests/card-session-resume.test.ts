// @vitest-environment jsdom
/**
 * 复习会话断点与「稍后」（review/card-session.ts）
 *
 * 断点续跑：中途退出时 leaveState() 留下剩余队列与当前下标；整轮走完返回 null。
 * 「稍后」：当前卡原地移到队尾，不评级不写盘，下一张照常可评。这里钉住队列
 * 顺序、onRate 是否被调用以及续跑起点，不复述内部渲染细节。
 */
import { describe, expect, it, vi } from 'vitest';
import { CardSession, type CardSessionOpts } from '../src/review/card-session';
import { setSettingsProvider } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';
import type { ReviewItem } from '../src/review/data';

/* card-session 会经 card-edit / core:http 间接 import obsidian；node/jsdom 单测里
   给个最小壳，仅让模块加载通过。被测的是断点与稍后的状态行为。 */
vi.mock('obsidian', () => ({
  Modal: class {},
  Setting: class {},
  requestUrl: async () => ({ status: 200, arrayBuffer: () => new ArrayBuffer(0) }),
  setIcon: () => {},
  Platform: {},
  ItemView: class {},
  Plugin: class {},
  moment: () => ({ isValid: () => false }),
}));

setSettingsProvider(() => DEFAULT_SETTINGS);

function makeItem(id: string, text: string): ReviewItem {
  return {
    id,
    filePath: `reader:book:${id}`,
    name: id,
    kind: 'card',
    card: { key: id, bookTitle: '书名', text },
    reviewHistory: [],
  } as unknown as ReviewItem;
}

function makeSession(queue: ReviewItem[], opts: Partial<CardSessionOpts> = {}): { session: CardSession; host: HTMLElement } {
  const host = document.createElement('div');
  const session = new CardSession({
    app: {} as CardSessionOpts['app'],
    host,
    queue,
    onRate: async () => undefined,
    onExit: () => undefined,
    ...opts,
  });
  return { session, host };
}

describe('leaveState：断点保留', () => {
  it('队列未走完时返回当前下标与剩余队列（同一引用，供重开接着跑）', () => {
    const queue = [makeItem('a', '甲'), makeItem('b', '乙'), makeItem('c', '丙')];
    const { session } = makeSession(queue);

    const state = session.leaveState();
    expect(state).not.toBeNull();
    expect(state!.index).toBe(0);
    expect(state!.queue).toBe(queue);
    expect(state!.queue).toHaveLength(3);
  });

  it('从上次断点下标续跑时，leaveState 记下该起点', () => {
    const queue = [makeItem('a', '甲'), makeItem('b', '乙'), makeItem('c', '丙')];
    const { session } = makeSession(queue, { startIndex: 1 });

    const state = session.leaveState();
    expect(state).not.toBeNull();
    expect(state!.index).toBe(1);
  });

  it('整轮走完（下标已到队尾）返回 null，不留断点', () => {
    const queue = [makeItem('a', '甲'), makeItem('b', '乙')];
    const { session: done } = makeSession(queue, { startIndex: queue.length });

    expect(done.leaveState()).toBeNull();
  });
});

describe('postponeCurrent：稍后', () => {
  it('当前卡移到队尾，不评级不写盘，下一张仍可评级', async () => {
    const a = makeItem('a', '甲');
    const b = makeItem('b', '乙');
    const c = makeItem('c', '丙');
    const queue = [a, b, c];
    const rated: Array<{ item: ReviewItem; rating: string }> = [];

    const { session, host } = makeSession(queue, {
      onRate: async (item, rating) => {
        rated.push({ item, rating: rating as string });
      },
    });

    (session as unknown as { postponeCurrent(): void }).postponeCurrent();

    // 当前卡 a 被挪到队尾，队列变成 b, c, a
    expect(queue.map((q) => q.id)).toEqual(['b', 'c', 'a']);
    // 会话重画了下一帧界面（不是只改了队列数据）
    expect(host.innerHTML.length).toBeGreaterThan(0);
    expect(host.querySelector('[data-act="postpone"]')).not.toBeNull();
    // 稍后不评级：onRate 一次都没被调
    expect(rated).toHaveLength(0);

    // 下一张 b 照常可评级
    await (session as unknown as { rate(r: string): Promise<void> }).rate('good');
    expect(rated).toHaveLength(1);
    expect(rated[0].item).toBe(b);
    expect(rated[0].rating).toBe('good');
  });

  it('连续稍后：每张都按序轮转到队尾，队列不丢卡', () => {
    const a = makeItem('a', '甲');
    const b = makeItem('b', '乙');
    const queue = [a, b];
    const { session } = makeSession(queue);

    (session as unknown as { postponeCurrent(): void }).postponeCurrent();
    expect(queue.map((q) => q.id)).toEqual(['b', 'a']);
    (session as unknown as { postponeCurrent(): void }).postponeCurrent();
    expect(queue.map((q) => q.id)).toEqual(['a', 'b']);
  });
});
