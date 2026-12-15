// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

import { FolderPickModal, pickFolderNative } from '../src/core/folder-pick';
import { TFolder } from 'obsidian';

const folders = [new TFolder('b'), new TFolder(''), new TFolder('a')];
const app = { vault: { getAllLoadedFiles: () => [...folders, { path: 'f.md' }] } } as never;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('原生文件夹选择', () => {
  it('排序与显示文本带勾选标记', () => {
    const m = new FolderPickModal(app, { selected: ['a'], mode: 'multi' });
    expect(m.getItems().map((f) => f.path)).toEqual(['', 'a', 'b']);
    expect(m.getItemText(new TFolder('a'))).toContain('已选');
    expect(m.getItemText(new TFolder('b'))).toContain('b');
  });

  it('单选立即提交', async () => {
    const m = new FolderPickModal(app, {});
    const p = m.pick();
    m.onChooseItem(new TFolder('a'));
    expect(await p).toEqual(['a']);
    expect(document.querySelector('.bzrv-panel-frame')).toBeNull();
  });

  it('多选累加、取消项后再关闭提交', async () => {
    vi.useFakeTimers();
    try {
      const m = new FolderPickModal(app, { mode: 'multi' });
      const p = m.pick();
      m.onChooseItem(new TFolder('a'));
      m.onChooseItem(new TFolder('b'));
      expect(m.getItemText(new TFolder('a'))).toContain('已选');
      m.onChooseItem(new TFolder('b'));
      m.onClose();
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toEqual(['a']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('多选时先 close 再 choose 不被取消提交', async () => {
    vi.useFakeTimers();
    try {
      const m = new FolderPickModal(app, { mode: 'multi' });
      const p = m.pick();
      m.onClose();
      m.onChooseItem(new TFolder('a'));
      await vi.advanceTimersByTimeAsync(1);
      expect(m.getItemText(new TFolder('a'))).toContain('已选');
      m.onClose();
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toEqual(['a']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('面板存在时抬高层级', async () => {
    const panel = document.createElement('div');
    panel.className = 'bzrv-panel-frame';
    document.body.appendChild(panel);
    const m = new FolderPickModal(app, {});
    const p = m.pick();
    expect(m.modalEl.parentElement).toBeTruthy();
    m.onChooseItem(new TFolder('a'));
    await p;
  });

  it('便捷函数返回 Promise', async () => {
    const p = pickFolderNative(app, { mode: 'single' });
    const modal = document.querySelector('.modal-container') ?? document.body.lastElementChild;
    expect(modal).toBeTruthy();
    expect(p).toBeInstanceOf(Promise);
    // 直接构造另一个实例收口，避免悬挂
    const m = new FolderPickModal(app, {});
    const p2 = m.pick();
    m.onChooseItem(new TFolder(''));
    expect(await p2).toEqual(['']);
    void p;
  });
});