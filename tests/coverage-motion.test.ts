// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  motionChargeStrip,
  motionDrawCard,
  motionFailFlash,
  motionHistory,
  motionQuestion,
  motionQuizCard,
  motionQuizJudge,
  motionQuizSetup,
  motionQuizSummary,
  motionQueueBoot,
  motionRatingBar,
  motionResult,
  motionSprintLoading,
  motionSprintReset,
  motionStats,
  motionSummary,
  motionTeardown,
} from '../src/review/motion';

const animation = { finished: Promise.resolve(), cancel: vi.fn() } as unknown as Animation;

beforeEach(() => {
  document.body.innerHTML = '';
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16));
  (Element.prototype as unknown as { animate: () => Animation }).animate = () => animation;
  (SVGElement.prototype as unknown as { getTotalLength: () => number }).getTotalLength = () => 10;
});

describe('复习动效全集', () => {
  it('队列首屏：光泽、发牌、急章、弹跳与空态', () => {
    const popup = document.createElement('div');
    popup.id = 'bzrv-popup';
    const c = document.createElement('div');
    popup.appendChild(c);
    c.innerHTML = `
      <div class="bzrv-q-strip"><span class="bzrv-q-strip-dot ok"></span></div>
      <div class="bzrv-q-col danger"><div class="bzrv-q-col-head"><span class="cnt">3</span></div>
        <div class="bzrv-q-card">a</div><div class="bzrv-q-card">b</div></div>
      <div class="bzrv-q-col warn"><div class="bzrv-q-card">c</div></div>
      <div class="bzrv-q-footer">f</div><div data-empty-host>e</div>`;
    document.body.appendChild(popup);
    motionQueueBoot(c);
    vi.advanceTimersByTime(1000);
    expect(c.querySelector('.bzrv-rv-seal')).toBeTruthy();
    expect(c.querySelector('.bzrv-rv-ring')).toBeTruthy();
  });

  it('点按、抽卡、加载、题面新题/判定/失败与收尾', () => {
    const strip = document.createElement('div');
    strip.innerHTML = '<button data-act="begin">开始</button>';
    document.body.appendChild(strip);
    motionChargeStrip(strip);
    motionDrawCard(strip);
    motionSprintReset();
    const host = document.createElement('div');
    host.innerHTML = `
      <div class="bzrv-sprint-loading">l</div>
      <div class="bzrv-sprint-qcard">
        <div class="bzrv-sprint-progress">1</div>
        <div class="bzrv-sprint-opt is-correct"><span class="bzrv-mark"><svg><path /></svg></span></div>
        <div class="bzrv-sprint-opt is-wrong">x</div>
        <div class="bzrv-sprint-opt">y</div>
      </div>`;
    document.body.appendChild(host);
    motionSprintLoading(host);
    motionQuestion(host, { text: 'q1', answered: false, correct: false });
    motionQuestion(host, { text: 'q1', answered: false, correct: false });
    motionQuestion(host, { text: 'q1', answered: true, correct: true });
    motionQuestion(host, { text: 'q1', answered: true, correct: false });
    motionFailFlash(host);
    vi.advanceTimersByTime(1000);
    expect(host.querySelector('.bzrv-rv-sweep')).toBeTruthy();
  });

  it('结果、结算、统计与历史', () => {
    const host = document.createElement('div');
    host.innerHTML = `
      <div class="bzrv-result"><div class="bzrv-result-ic"><svg><path /></svg></div>
        <div class="bzrv-result-score">42</div><div class="bzrv-result-rating">优</div>
        <button class="bzrv-btn">a</button></div>
      <div class="bzrv-summary"><div class="bzrv-summary-title">t</div>
        <div class="bzrv-summary-stats"><span class="st"><b>12</b></span></div>
        <div class="bzrv-summary-streak"><b>3</b></div><button class="bzrv-btn">b</button></div>
      <div class="stats"><div class="stat-card"><span class="v">7</span></div><div class="sec">s</div>
        <div class="soft-fill"></div><div class="bar-fill"></div><div class="top-row is-top">r</div>
        <div class="kv-inline">k</div></div>
      <div class="hist"><div class="bzrv-review-history-status">s</div>
        <div class="bzrv-review-history-item"><span class="bzrv-review-history-dot"></span>
          <span class="bzrv-review-history-line"></span><span class="bzrv-review-history-row"></span></div></div>`;
    document.body.appendChild(host);
    motionResult(host);
    motionSummary(host, '优');
    motionQuizSummary(host, '完成');
    motionStats(host);
    motionHistory(host);
    motionRatingBar(host);
    vi.advanceTimersByTime(1000);
    expect(host.querySelector('.bzrv-rv-seal')).toBeTruthy();
    expect(host.textContent).toContain('42');
  });

  it('做题设置、题面与判定', () => {
    const c = document.createElement('div');
    c.innerHTML = `<div class="bzrv-qp-sec">s</div><div class="bzrv-qp-meta">m</div>
      <div class="bzrv-qp-start">go</div><div class="bzrv-qp-foot">f</div>`;
    document.body.appendChild(c);
    motionQuizSetup(c);
    const pop = document.createElement('div');
    pop.innerHTML = `<div class="bzrv-quiz-question">q</div>
      <button class="quiz-option-btn correct"><span class="check-mark">✓</span></button>
      <button class="quiz-option-btn wrong">x</button>`;
    document.body.appendChild(pop);
    motionQuizCard(pop);
    motionQuizJudge(pop, true);
    motionQuizJudge(pop, false);
    vi.advanceTimersByTime(1000);
    motionTeardown();
    expect(pop.textContent).toContain('✓');
  });
});