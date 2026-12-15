// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
const progress = { setMessage: vi.fn(), hide: vi.fn() };
vi.mock('../src/core/notice', () => ({
  notice: (...a: unknown[]) => noticeFn(...a),
  notify: () => progress,
}));
vi.mock('../src/core/app', () => ({ getApp: () => ({}) }));
vi.mock('../src/core/mask-dismiss', () => ({ bindMaskDismiss: vi.fn() }));
vi.mock('../src/core/scope', () => ({ markOwned: vi.fn() }));
vi.mock('../src/core/ui/focus-trap', () => ({ trapPanelFocus: vi.fn() }));
vi.mock('../src/core/z-order', () => ({ topifyZ: vi.fn() }));
vi.mock('../src/core/domain-bus', () => ({ emitDomainEvent: vi.fn() }));
vi.mock('../src/core/ui', () => ({ mountIcons: vi.fn(), uiSuggest: vi.fn() }));
vi.mock('../src/review/motion', () => ({ motionQuizSetup: vi.fn(), motionQuizSummary: vi.fn() }));
const ready = vi.fn(async () => true);
const ready2 = vi.fn(async () => true);
vi.mock('../src/review/ai-guide', () => ({ aiReadyOrGuide: () => ready(), isAiReady: () => ready2() }));
vi.mock('../src/core/path-picker', () => ({ openPathPicker: vi.fn() }));
vi.mock('../src/review/render', () => ({
  quizPracticeSetupHtml: (p: any) => `
    <div class="bzrv-qp">
      <button data-act="close">关闭</button>
      <button data-scope="all">全部</button>
      <button data-scope="folder">文件夹</button>
      <button data-scope="note">单篇</button>
      ${p.folders.map((f: string) => `<button data-rm-folder="${f}">${f}</button>`).join('')}
      <button data-act="pick-folders">选文件夹</button>
      <input data-role="note-input" value="${p.notePath}" />
      <span class="count">${p.bankCount ?? 'x'}</span>
      <span class="ai">${p.aiReady}</span>
      <button data-act="start">开始</button>
    </div>`,
  quizPracticeSummaryHtml: (p: any) => `<div class="sum"><b>${p.correct}</b><i>${p.wrong}</i><u>${p.skipped}</u><em>${p.accuracy}</em><button data-act="again">再来</button><button data-act="finish">完成</button></div>`,
}));
const paths = vi.fn(() => ['a.md']);
vi.mock('../src/review/quiz-panel-data', () => ({
  resolveScopeNotes: (...a: unknown[]) => paths(...a),
  listVaultNotes: () => ['a.md', 'b.md'],
  collectQuestionsForNotes: vi.fn(async () => [{ q: 1 }]),
  pickRoundQuestions: vi.fn((list: unknown[]) => list),
  reviewBatchForScope: () => 10,
}));

const quizUI: any = vi.hoisted(() => ({
  _sessionActive: false,
  last: null as any,
  manager: { loadQuiz: vi.fn(async () => ({ notes: { 'a.md': [{}, {}] } })) },
  ensureQuestions: vi.fn(async () => undefined),
  startReviewSession: vi.fn(),
  endReviewSession: vi.fn(),
  close: vi.fn(),
}));
vi.mock('../src/review/quiz-core', () => ({
  ensureQuiz: vi.fn(),
  quizUI,
}));

import { openQuizPanel, unloadQuizPanel } from '../src/review/quiz-panel';
import { setSettingsProvider } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20));
  await Promise.resolve();
};

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  progress.setMessage.mockReset();
  progress.hide.mockReset();
  ready.mockReset().mockResolvedValue(true);
  ready2.mockReset().mockResolvedValue(true);
  paths.mockReset().mockReturnValue(['a.md']);
  setSettingsProvider(() => ({ ...DEFAULT_SETTINGS }));
  quizUI._sessionActive = false;
  quizUI.ensureQuestions.mockClear();
  quizUI.startReviewSession.mockClear();
  quizUI.startReviewSession.mockImplementation((opts: any) => { quizUI.last = opts; });
  quizUI.endReviewSession.mockClear();
  quizUI.manager.loadQuiz.mockClear();
  unloadQuizPanel();
});

describe('做题练习面板', () => {
  it('打开后渲染设置页与题库计数', async () => {
    await openQuizPanel({} as never);
    await flush();
    expect(document.getElementById('bzrv-quiz-practice-popup')).toBeTruthy();
    expect(document.body.textContent).toContain('开始');
    expect(quizUI.manager.loadQuiz).toHaveBeenCalled();
  });

  it('切换范围、移除文件夹、选择文件夹回调', async () => {
    const { openPathPicker } = await import('../src/core/path-picker');
    await openQuizPanel({} as never);
    await flush();
    document.querySelector<HTMLElement>('[data-scope="folder"]')!.click();
    await flush();
    paths.mockReturnValue([]);
    document.querySelector<HTMLElement>('[data-act="pick-folders"]')!.click();
    const opts = (openPathPicker as any).mock.calls[0][0];
    opts.onConfirm(['dir']);
    await flush();
    expect(document.body.textContent).toContain('dir');
    document.querySelector<HTMLElement>('[data-rm-folder="dir"]')?.click();
    await flush();
  });

  it('单篇输入与失焦重渲染', async () => {
    await openQuizPanel({} as never);
    await flush();
    document.querySelector<HTMLElement>('[data-scope="note"]')!.click();
    await flush();
    const input = document.querySelector<HTMLInputElement>('[data-role="note-input"]')!;
    input.value = 'b.md';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(document.querySelector<HTMLInputElement>('[data-role="note-input"]')?.value).toBe('b.md');
  });

  it('关闭按钮隐藏面板', async () => {
    await openQuizPanel({} as never);
    await flush();
    document.querySelector<HTMLElement>('[data-act="close"]')!.click();
    expect(document.getElementById('bzrv-quiz-practice-popup')?.style.display).toBe('none');
  });

  it('路径为空提示；AI 未就绪直接返回', async () => {
    paths.mockReturnValue([]);
    await openQuizPanel({} as never);
    await flush();
    document.querySelector<HTMLElement>('[data-act="start"]')!.click();
    await flush();
    expect(noticeFn).toHaveBeenCalled();

    paths.mockReturnValue(['a.md']);
    ready.mockResolvedValue(false);
    await openQuizPanel({} as never);
    await flush();
    document.querySelector<HTMLElement>('[data-act="start"]')!.click();
    await flush();
    expect(quizUI.ensureQuestions).not.toHaveBeenCalled();
  });

  it('开始会话：批量备题、启动、成绩小结与再来一轮', async () => {
    await openQuizPanel({} as never);
    await flush();
    document.querySelector<HTMLElement>('[data-act="start"]')!.click();
    await flush();
    expect(progress.setMessage).toHaveBeenCalled();
    expect(progress.hide).toHaveBeenCalled();
    expect(quizUI.startReviewSession).toHaveBeenCalled();
    const cb = quizUI.last.onComplete;
    cb({ correct: 8, wrong: 1, total: 9, accuracy: 88 });
    expect(document.body.textContent).toContain('8');
    document.querySelector<HTMLElement>('[data-act="again"]')!.click();
    await flush();
    expect(document.querySelector('[data-act="start"]')).toBeTruthy();
  });

  it('没有可出的题时提示', async () => {
    const data = await import('../src/review/quiz-panel-data');
    (data.pickRoundQuestions as any).mockReturnValueOnce([]);
    await openQuizPanel({} as never);
    await flush();
    document.querySelector<HTMLElement>('[data-act="start"]')!.click();
    await flush();
    expect(noticeFn).toHaveBeenCalled();
  });

  it('会话在途不重开；卸载清理', async () => {
    quizUI._sessionActive = true;
    await openQuizPanel({} as never);
    expect(noticeFn).toHaveBeenCalled();
    quizUI._sessionActive = false;
    await openQuizPanel({} as never);
    await flush();
    unloadQuizPanel();
    expect(document.getElementById('bzrv-quiz-practice-popup')).toBeNull();
  });
});