// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const escHandlers: Array<{ close: () => void; isVisible: () => boolean }> = [];
vi.mock('../src/core/esc-manager', () => ({
  escManager: {
    register: vi.fn((_id: string, h: { close: () => void; isVisible: () => boolean }) => {
      escHandlers.push(h);
      return { unregister: vi.fn() };
    }),
  },
}));
vi.mock('../src/core/ui/icon', () => ({ uiIcon: () => document.createElement('span') }));
vi.mock('../src/core/mask-dismiss', () => ({ bindMaskDismiss: vi.fn() }));
vi.mock('../src/core/z-order', () => ({ allocZ: () => 12 }));
vi.mock('../src/core/scope', () => ({ markOwned: vi.fn() }));

import { bindMaskDismiss } from '../src/core/mask-dismiss';
import { openLightbox, closeLightbox } from '../src/core/ui/lightbox';

beforeEach(() => {
  document.body.innerHTML = '';
  document.body.style.overflow = '';
  escHandlers.length = 0;
  vi.clearAllMocks();
});

describe('媒体灯箱', () => {
  it('单图：锁定页面滚动，关闭还原', () => {
    const { close } = openLightbox({ src: 'app://x/a.png?path=a.png', title: '照片', caption: '说明' });
    const mask = document.body.querySelector<HTMLElement>('.bzrv-lightbox')!;
    expect(mask).toBeTruthy();
    expect(mask.querySelector<HTMLImageElement>('img')?.src).toContain('a.png');
    expect(mask.querySelector('.bzrv-lightbox-title')?.textContent).toBe('照片');
    expect(mask.querySelector('.bzrv-lightbox-foot')?.textContent).toBe('说明');
    expect(document.body.style.overflow).toBe('hidden');
    expect(bindMaskDismiss).toHaveBeenCalled();

    close();
    expect(document.body.querySelector('.bzrv-lightbox')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('按后缀识别视频/音频，查询串不影响判断', () => {
    openLightbox({ src: 'https://x/a.mp4?token=1', caption: '视频' });
    expect(document.body.querySelector('video')?.src).toContain('.mp4');
    closeLightbox();

    openLightbox({ src: 'https://x/a.m4a', type: 'audio' });
    expect(document.body.querySelector('audio')?.src).toContain('.m4a');
    closeLightbox();
  });

  it('多图：首末箭头禁用，按钮与左右键翻图，惰性取地址', () => {
    const srcOf = vi.fn((i: number) => `https://x/${i}.png`);
    const items = [0, 1, 2].map((i) => ({
      src: '',
      srcOf: () => srcOf(i),
      title: `第${i}张`,
      caption: `说明${i}`,
    }));
    const { close } = openLightbox({ items, index: 99, title: '组' });
    const prev = document.body.querySelector<HTMLButtonElement>('.bzrv-lightbox-prev')!;
    const next = document.body.querySelector<HTMLButtonElement>('.bzrv-lightbox-next')!;

    expect(document.body.querySelector('.bzrv-lightbox-title')?.textContent).toBe('第2张');
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(true);
    expect(srcOf).toHaveBeenCalledWith(2);

    prev.click();
    expect(document.body.querySelector('.bzrv-lightbox-title')?.textContent).toBe('第1张');
    expect(srcOf).toHaveBeenCalledWith(1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(document.body.querySelector('.bzrv-lightbox-title')?.textContent).toBe('第0张');
    expect(prev.disabled).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(document.body.querySelector('.bzrv-lightbox-title')?.textContent).toBe('第1张');

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.body.querySelector('.bzrv-lightbox-title')?.textContent).toBe('第1张');

    close();
  });

  it('关闭按钮与 ESC 句柄都能关；重复关闭幂等', () => {
    openLightbox({ src: 'a.png' });
    const mask = document.body.querySelector<HTMLElement>('.bzrv-lightbox')!;
    mask.querySelector<HTMLButtonElement>('.bzrv-lightbox-close')!.click();
    expect(document.body.querySelector('.bzrv-lightbox')).toBeNull();

    openLightbox({ src: 'b.png' });
    const handler = escHandlers.at(-1)!;
    expect(handler.isVisible()).toBe(true);
    handler.close();
    expect(document.body.querySelector('.bzrv-lightbox')).toBeNull();
    closeLightbox();
    closeLightbox();
  });

  it('再开一个会先关旧的，保证单例', () => {
    openLightbox({ src: 'a.png' });
    openLightbox({ src: 'b.png' });
    expect(document.body.querySelectorAll('.bzrv-lightbox')).toHaveLength(1);
    closeLightbox();
  });
});