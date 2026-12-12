/**
 * 同路径串行写队列（core/storage.ts 的 enqueueFileTask）
 *
 * 同一文件被多个入口并发「读→改→写」时，后写者可能拿陈旧基线覆盖先写者（丢写）。
 * 队列把每个事务整体 FIFO 串行：同路径按提交顺序跑完；前序抛错只上抛自己，
 * 不堵后续；异路径互不排队。
 */
import { describe, expect, it } from 'vitest';
import { enqueueFileTask } from '../src/core/storage';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('enqueueFileTask：同路径串行', () => {
  it('并发提交按提交顺序串行执行，后写不覆盖先写', async () => {
    const path = 'storage/queue-order.json';
    const order: string[] = [];

    const first = enqueueFileTask(path, async () => {
      await sleep(15);
      order.push('first');
    });
    const second = enqueueFileTask(path, async () => {
      order.push('second');
    });

    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
  });

  it('读改写串到同一基线：两条并发事务都落盘，计数不丢', async () => {
    const path = 'storage/queue-count.json';
    let count = 0;

    const tasks = [0, 1, 2].map(() =>
      enqueueFileTask(path, async () => {
        await sleep(5);
        count += 1;
      }),
    );
    await Promise.all(tasks);
    expect(count).toBe(3);
  });

  it('前序任务抛错不阻塞后续任务，失败只上抛自己那条', async () => {
    const path = 'storage/queue-fail.json';
    const after: string[] = [];

    const boom = enqueueFileTask(path, async () => {
      throw new Error('boom');
    });
    const later = enqueueFileTask(path, async () => {
      after.push('later');
      return 'ok';
    });

    await expect(boom).rejects.toThrow('boom');
    await expect(later).resolves.toBe('ok');
    expect(after).toEqual(['later']);
  });

  it('不同路径互不排队，两条并行事务都能跑完', async () => {
    const res = await Promise.all([
      enqueueFileTask('storage/queue-a.json', async () => 'a'),
      enqueueFileTask('storage/queue-b.json', async () => 'b'),
    ]);
    expect(res).toEqual(['a', 'b']);
  });
});
