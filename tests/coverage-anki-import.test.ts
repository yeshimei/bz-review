// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a) }));
const flow = vi.fn(async () => 'skip');
vi.mock('../src/core/flow-dialog', () => ({ openFlowDialog: (...a: unknown[]) => flow(...a) }));
vi.mock('../src/core/scope', () => ({ markOwned: vi.fn() }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: any) => {
    const popup = document.createElement('div');
    popup.innerHTML = o.content;
    document.body.appendChild(popup);
    return { popup, close: vi.fn(() => popup.remove()) };
  },
}));
const sniff = vi.fn(() => 'text');
vi.mock('../src/review/anki-file', () => ({ ANKI_ACCEPT: '.txt', sniffAnkiPick: (...a: unknown[]) => sniff(...a) }));
const parsed = vi.hoisted(() => ({ cards: [] as any[], stats: {} as any }));
vi.mock('../src/review/anki-cards', () => ({ parseAnkiFile: () => parsed }));
vi.mock('../src/review/anki-media', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, ankiMediaDir: () => 'anki-media', planAnkiMedia: () => ({ renamed: 0, writes: [], matched: new Map() }) };
});
const startApkg = vi.fn(async () => undefined);
vi.mock('../src/review/apkg-import-ui', () => ({ startApkgImport: (...a: unknown[]) => startApkg(...a) }));
vi.mock('../src/review/app', () => ({ reviewApp: { refreshPanel: vi.fn(async () => {}) } }));

import { importAnkiFromPicker } from '../src/review/anki-import';

const app = {
  vault: {
    adapter: {
      list: vi.fn(async () => ({ files: [] })),
      exists: vi.fn(async () => true),
      mkdir: vi.fn(async () => undefined),
      writeBinary: vi.fn(async () => undefined),
    },
  },
} as never;

function fileInput(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('input[type="file"]')!;
}

function file(name: string, text: string, type = 'text/plain'): File {
  const f = new File([text], name, { type });
  if (!('arrayBuffer' in f)) {
    (f as any).arrayBuffer = async () => new TextEncoder().encode(text).buffer;
  }
  return f;
}

function pick(input: HTMLInputElement, files: File[]): void {
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change'));
}

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20));
  await Promise.resolve();
};

function stats(over: any = {}): any {
  return { cards: 1, qa: 1, cloze: 0, occlusion: 0, reversed: 0, multiCloze: 0, skipped: {}, media: 0, mediaNames: 0, mediaMatched: 0, mediaMissing: 0, renamed: 0, tagged: 0, ...over };
}

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  flow.mockReset().mockResolvedValue('skip');
  sniff.mockReset().mockReturnValue('text');
  startApkg.mockClear();
  parsed.cards = [{ card: { key: 'k1', text: 'q', mode: 'flashcard', qa: { q: 'q', a: 'a', at: 1 } }, syntax: 'qa' }];
  parsed.stats = stats();
});

describe('Anki 文本导入', () => {
  it('选文本→预览→确认写盘', async () => {
    const dm = { addCards: vi.fn(async () => ({ added: 1, skipped: 0, rejected: 0, keys: ['k1'] })) } as never;
    const p = importAnkiFromPicker(app, dm);
    await flush();
    pick(fileInput(), [file('anki.txt', 'front;back')]);
    await flush();
    expect(document.body.textContent).toContain('anki.txt');
    document.querySelector<HTMLElement>('[data-act="anki-confirm"]')?.click();
    await flush();
    expect((dm as any).addCards).toHaveBeenCalled();
    await p;
  });

  it('取消预览不写盘', async () => {
    const dm = { addCards: vi.fn() } as never;
    const p = importAnkiFromPicker(app, dm);
    await flush();
    pick(fileInput(), [file('anki.txt', 'x')]);
    await flush();
    document.querySelector<HTMLElement>('[data-act="anki-cancel"]')?.click();
    await flush();
    expect((dm as any).addCards).not.toHaveBeenCalled();
    await p;
  });

  it('未识别类型提示并结束', async () => {
    sniff.mockReturnValue('unsupported');
    const p = importAnkiFromPicker(app, {} as never);
    await flush();
    pick(fileInput(), [file('x.bin', 'x')]);
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    await p;
  });

  it('整包转交 apkg 导入', async () => {
    sniff.mockReturnValue('package');
    const p = importAnkiFromPicker(app, {} as never);
    await flush();
    pick(fileInput(), [file('deck.apkg', 'PK')]);
    await flush();
    expect(startApkg).toHaveBeenCalled();
    await p;
  });

  it('没有解析出卡时给出跳过原因', async () => {
    parsed.cards = [];
    parsed.stats = stats({ skipped: { empty: 1, short: 2, emptyFront: 3, emptyBack: 4, noCloze: 5 } });
    const p = importAnkiFromPicker(app, {} as never);
    await flush();
    pick(fileInput(), [file('empty.txt', '')]);
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    await p;
  });

  it('取消选择文件：focus 后宽限结束返回', async () => {
    vi.useFakeTimers();
    try {
      const p = importAnkiFromPicker(app, {} as never);
      await Promise.resolve();
      const input = fileInput();
      Object.defineProperty(input, 'files', { configurable: true, value: [] });
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(2100);
      await p;
      expect(startApkg).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('显式取消事件立即结束', async () => {
    const p = importAnkiFromPicker(app, {} as never);
    await flush();
    fileInput().dispatchEvent(new Event('cancel'));
    await p;
  });
});

describe('Anki 媒体补选', () => {
  it('跳过媒体时保留占位并提示缺失', async () => {
    parsed.stats = stats({ media: 1, mediaNames: 1, mediaMissing: 0 });
    parsed.cards = [{ card: { key: 'k1', text: 'q', media: { images: ['x.png'] } }, syntax: 'qa', mediaRefs: ['x.png'] }];
    const dm = { addCards: vi.fn(async () => ({ added: 1, keys: ['k1'] })) } as never;
    const p = importAnkiFromPicker(app, dm);
    await flush();
    pick(fileInput(), [file('anki.txt', 'x')]);
    await flush();
    expect(flow).toHaveBeenCalled();
    expect(document.body.textContent).toContain('anki.txt');
    document.querySelector<HTMLElement>('[data-act="anki-confirm"]')?.click();
    await flush();
    await p;
  });
});