/**
 * 做题家 UI（ticket 17 修正版：对齐源码 QuizMasterUI 逐字）
 * 模块单例 quizUI（复习域联动）。
 * 深审批 C（2026-09-19）：U1 放弃确认在途 confirming 旗标拦截键盘穿透；U建5 答对持久化失败
 * 恢复作答态时清正确项高亮；U5/C7 ESC 层 id 改 'bz-review-quiz' + handle 存实例、
 * _teardownModal 显式注销（消 N 题累积）；C9 删题失败文案收口 notifyActionError；
 * A5 删生产死链 updateQuiz（quiz-core/index.quizUpdate 同批删）。
 */
import { TFile, type App } from 'obsidian';
import { notice, notify, notifyActionError } from '../../core/notice';
import { bindMaskDismiss } from '../../core/mask-dismiss';
import { openFlowDialog } from '../../core/flow-dialog';
import { escManager } from '../../core/esc-manager';
import { allocZ } from '../../core/z-order';
import { uiIconSpan, mountIcons } from '../../core/ui';
import { iconSpan } from '../../core/ui/str';
import { getApp } from '../../core/app';
import { QuizManager } from './manager';
import { originOfQuestion, shuffleQuizOptions } from '../quiz-option-shuffle';
import { QuestionGenerator } from './generator';
import { gradeQuizPick } from './grading';
import { escapeHtml } from '../../core/utils';
import type { QuizQuestion } from './manager';
import type { AIService } from '../../core/ai';
import { motionQuizCard, motionQuizJudge } from '../motion';

import { markOwned } from '../../core/scope';
import { locale, t } from '../../i18n/strings';

/** 做题家从全局设置读取的子集（ensureQuiz 注入的 getSettings() 形状兼容此接口） */
interface QuizSettings {
  enableMultipleChoice?: boolean;
  questionsPerNote?: string;
  difficulty?: string;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
}

/** 从未知异常取人话消息（catch 变量收窄为 unknown，不再用 any；
 *  带 message 的普通对象也认，行为对齐原 e.message） */
function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) {
    const m = (e as { message?: unknown }).message;
    return typeof m === 'string' ? m : '';
  }
  return '';
}

/** 确定性失败状态码：鉴权失效 401/403、付费/额度 402、限流 429——重试不会变好 */
const DETERMINISTIC_STATUS = new Set(['401', '402', '403', '429']);

/**
 * 是否为确定性失败（密钥失效 / 被限流 / 配额额度耗尽）。
 * 这类错误逐篇重试只会把同一错误再烧一遍额度，本批应直接中止；
 * 网络类瞬时错误（TypeError、超时、断连）不在此列，仍可继续逐篇试。
 */
function isDeterministicAiError(e: unknown): boolean {
  const msg = errMessage(e);
  const status = /API\s*(\d{3})/.exec(msg)?.[1];
  if (status && DETERMINISTIC_STATUS.has(status)) return true;
  /* 部分网关把额度不足写在报文里、不带状态码前缀，按文案兜底识别 */
  return /insufficient|quota|balance|rate limit|too many requests|额度|余额|限流/i.test(msg);
}

/** HTML 字符串落到节点：DOMParser 解析后逐节点 importNode 装入，语义同 innerHTML 赋值，
 *  但不直接写 innerHTML/outerHTML（避开 no-unsanitized 与 sdl/no-inner-html）。 */
function setMarkup(el: HTMLElement, html: string): void {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  el.replaceChildren(...Array.from(doc.body.childNodes, (n) => document.importNode(n, true)));
}

/** 复习联动结果：一轮做题会话完成后的统计（复习域经 onComplete 接收） */
export interface QuizReviewResults {
  correct: number;
  wrong: number;
  total: number;
  accuracy: number;
}

/** ticket 156：答对后亮绿反馈到自动进入下一题的延时（用户拍板 0.8 秒） */
const CORRECT_JUMP_DELAY_MS = 800;

/** 判定动效取题面弹窗（onclick 闭包内无 popup 引用；判定时弹窗必已连入 DOM） */
function quizPopupEl(): HTMLElement | null {
  return document.getElementById('bzrv-quiz-popup');
}

/** 清理选项文本，去除可能的前缀如 "A." "A、" "A)" "(A)" 等（renderModal 拆分） */
function cleanOptionText(text: string): string {
  if (!text) return '';
  // 匹配开头可能的字母（A-D）+ 标点，或带括号的
  const match = text.match(/^([A-D])\s*[.、:：)）]\s*/);
  if (match) {
    return text.substring(match[0].length).trim();
  }
  // 匹配 (A) 形式
  const matchParen = text.match(/^\(([A-D])\)\s*/);
  if (matchParen) {
    return text.substring(matchParen[0].length).trim();
  }
  return text.trim();
}

export class QuizMasterUI {
  static ai: AIService | null = null;
  static settings: QuizSettings = {};
  /**
   * 实例镜像：复习域经 quizUI.ai 读取。静态属性不挂在实例上（JS 中 quizUI.ai 恒为
   * undefined），故 ensureQuiz 时同步设置本字段，复习域判断才生效。
   */
  ai: AIService | null = null;

  mask: HTMLElement | null = null;
  popup: HTMLElement | null = null;
  currentQuestions: QuizQuestion[] = [];
  currentIndex = 0;

  // 复习联动（仅经 startReviewSession/endReviewSession 契约访问，复习域不得直接改写）
  // ticket 141：普通做题模式删除（独立入口 ticket 098 退役后已是死代码）——做题家只是
  // 复习流程中的一环，会话只能经 startReviewSession 开启，不再存在「无 onComplete 的裸会话」
  _sessionActive = false;
  onComplete: ((results: QuizReviewResults) => void) | null = null;
  correctCount = 0;
  wrongCount = 0;
  totalQuestions = 0;

  generator = new QuestionGenerator();
  /** ticket 098:多选提交按钮暂存（renderModal 选项后补挂，保证位于选项下方） */
  _pendingSubmitBtn: HTMLElement | null = null;
  /** 解析块（每题一个）：答完就把模型给的 explain 摊出来。
   *  真机 2026-11-13 抓到：题目生成时明明要求了 explain，这里却从不渲染，
   *  答对自动跳走、答错也只亮正确项——用户永远看不到「为什么」。 */
  private _explainEl: HTMLElement | null = null;
  /** ticket 141：做题键盘快捷键句柄（1-4/A-D 选择、Enter 提交/下一题；ESC 走 escManager） */
  private _keyHandler: ((e: KeyboardEvent) => void) | null = null;
  /** ticket 156：答对自动跳题延时句柄（亮绿 0.8s 再进下一题） */
  private _jumpTimer: number | null = null;
  /** U5/C7：题面 ESC 层句柄（renderModal 注册、_teardownModal 显式注销——消 N 题层累积） */
  private _escHandle: { unregister: () => void } | null = null;
  /** U1：放弃确认框在途旗标——打开置位、settle 复位；_keyHandler/finishQuiz 首行拦截，
   *  防确认框期间 Enter/1-4 穿透题面（确认框不关、底下会话被键盘走完） */
  private confirming = false;

  shuffleArray<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /** A5（深审批 C）：updateQuiz 删除——「更新题库」入口已随 ADR-0045 退役，
   *  quiz-core/index.quizUpdate → 本方法 → manager.loadActiveItems 整链生产死（仅测试直达）。 */

  /**
   * 确保指定笔记都有题目（源码 L346-398 逐字）
   *
   * `opts.onProgress` 给了就**不再自建进度框**：调用方（做题练习面板）外层已经有一条
   * 「正在备题（i/N 篇）」，这里再弹一条「正在为 N 篇笔记批量生成题目」等于同一件事
   * 说两遍，两条 toast 还会叠在屏幕上互相盖。消息统一回流给外层那条框。
   */
  async ensureQuestions(notePaths: string[], opts?: { onProgress?: (msg: string) => void }): Promise<void> {
    const app = getApp();
    const quiz = await this.manager.loadQuiz(app);
    const settings: QuizSettings = QuizMasterUI.settings || {};
    const enableMultipleChoice = settings.enableMultipleChoice !== false;
    const questionsPerNote = parseInt(settings.questionsPerNote ?? '', 10) || 0;
    const difficulty = settings.difficulty || 'random';

    // 找出缺少题目的笔记
    const missing: { id: string; content: string }[] = [];
    for (const path of notePaths) {
      const existing = quiz.notes[path];
      if (!existing || existing.length === 0) {
        const file = app.vault.getAbstractFileByPath(path);
        if (!file || !(file instanceof TFile)) continue;
        const content = await app.vault.read(file);
        if (content.trim()) missing.push({ id: path, content });
      }
    }

    if (!missing.length) return;

    // 批量生成（一次 AI 调用）：常驻单框动态更新
    let h: ReturnType<typeof notify> | null = null;
    if (QuizMasterUI.ai) {
      try {
        // 外层接管进度时不另起一条（见方法头注释）
        h = opts?.onProgress
          ? null
          : notify(t('qs.batchStart', { n: missing.length }), { type: 'progress', dedupeKey: 'quiz-generate' });
        const batchResult = await this.generator.generateBatch(missing, QuizMasterUI.ai, enableMultipleChoice, questionsPerNote, difficulty);
        let batchOk = 0;
        // G3：AI 返回后 RMW 入队基于磁盘现值合并——批量出题的长耗时窗口内并发删题
        // （答题出库）按序落盘，写回不再用进入时的陈旧快照覆盖（答对的题复活）
        await this.manager.mutateQuiz(app, (quiz) => {
          for (const [path, qs] of Object.entries(batchResult)) {
            if (qs.length) {
              quiz.notes[path] = qs;
              batchOk++;
            }
          }
        });
        if (h) {
          h.setType('success');
          h.setMessage(t('qs.batchDone', { n: batchOk }));
        } else {
          opts?.onProgress?.(t('qs.batchDone', { n: batchOk }));
        }
        return;
      } catch (e: unknown) {
        const msg = errMessage(e);
        console.warn('批量出题失败，降级为逐篇:', msg);
        // 确定性失败（密钥失效/限流/配额）：逐篇重试只会重复烧额度，本批直接中止并给清楚提示
        if (isDeterministicAiError(e)) {
          const errParen = msg ? (locale() === 'zh' ? `（${msg}）` : ` (${msg})`) : '';
          const failMsg = t('qs.partialFail', { n: missing.length, error: errParen });
          if (h) {
            h.setType('warning');
            h.setMessage(failMsg);
          } else {
            notify(failMsg, { type: 'warning', dedupeKey: 'quiz-generate' });
          }
          return;
        }
        if (opts?.onProgress) opts.onProgress(t('qs.batchFallback'));
        else notify(t('qs.batchFallback'), { type: 'warning', dedupeKey: 'quiz-generate' });
      }
    }

    // fallback：逐篇生成
    let okCount = 0;
    let failCount = 0;
    let firstError = '';
    for (const note of missing) {
      try {
        if (!QuizMasterUI.ai) throw new Error(t('qs.noAi'));
        const qs = await this.generator.generate(note.content, QuizMasterUI.ai, enableMultipleChoice, questionsPerNote, difficulty);
        if (qs.length) {
          // G3：单篇写走 RMW（saveQuestionsForNote），不再持陈旧快照整体覆盖
          await this.manager.saveQuestionsForNote(app, note.id, qs);
          okCount++;
        } else {
          failCount++;
        }
      } catch (e: unknown) {
        const msg = errMessage(e);
        console.warn(`出题失败 ${note.id}:`, msg);
        if (!firstError) firstError = msg || t('ai.error.unknown');
        failCount++;
        // 确定性失败（鉴权失效/限流/配额）：本批不再逐篇重试，直接中止
        if (isDeterministicAiError(e)) break;
      }
    }
    if (okCount > 0) notify(t('qs.batchDone', { n: okCount }), { type: 'success' });
    if (failCount > 0) notify(t('qs.partialFail', { n: failCount, error: firstError ? (locale() === 'zh' ? `（${firstError}）` : ` (${firstError})`) : '' }), { type: 'warning', dedupeKey: 'quiz-generate' });
  }

  /** ticket 141：普通做题模式（startQuiz/showLoadingPopup）删除——独立入口 ticket 098 退役后
   *  已无调用方，做题家只作为复习流程一环经 startReviewSession 进入。 */

  /**
   * 复习联动契约：开始一轮做题会话（复习经此进入做题模式）——ticket 141 起唯一入口。
   * 会话状态（_sessionActive/currentQuestions/计数/onComplete）只允许在本方法内设置，
   * 复习域禁止直接改写——契约化后复习域只需调用本方法与 endReviewSession。
   * 「打乱出题顺序」设置在会话入口生效（原普通模式行为迁移，设置项保留语义不变）。
   * 「打乱选项顺序」也在入口生效：每题选项重排一次，正确项索引跟着重映射。
   */
  startReviewSession(opts: { questions: QuizQuestion[]; onComplete: ((results: QuizReviewResults) => void) | null }): void {
    this._sessionActive = true;
    this.confirming = false; // U1 防御：上一轮强制 close 时若确认框在途，新会话不复用旧旗标
    const shuffle = QuizMasterUI.settings?.shuffleQuestions !== false;
    const ordered = shuffle ? this.shuffleArray([...opts.questions]) : [...opts.questions];
    const shuffleOpts = QuizMasterUI.settings?.shuffleOptions !== false;
    this.currentQuestions = shuffleQuizOptions(ordered, shuffleOpts);
    this.currentIndex = 0;
    this.correctCount = 0;
    this.wrongCount = 0;
    this.totalQuestions = this.currentQuestions.length;
    this.onComplete = opts.onComplete;
    this.showQuestion();
  }

  /** 复习联动契约：结束做题会话（结算回调已消费后由复习域调用，收尾弹窗；防御性结算防悬挂） */
  endReviewSession(): void {
    const cb = this.onComplete;
    this.onComplete = null;
    this._sessionActive = false;
    if (cb) cb(this._buildResults());
    this._teardownModal();
  }

  /** 渲染单题（源码 L514-676 逐字） */
  renderModal(q: QuizQuestion): void {
    this._teardownModal(); // 换题过渡：只拆 DOM，不触发 close 的复习结算语义
    this._pendingSubmitBtn = null;

    const mask = createDiv();
    mask.id = 'bzrv-quiz-mask';
    this.mask = mask;
    mask.style.zIndex = String(allocZ()); // ADR-0067：换题重建 DOM，创建即显示即发号（popup 为 mask 子节点随动）
    const popup = createDiv();
    popup.id = 'bzrv-quiz-popup';
    this.popup = popup;

    const header = createDiv();
    header.className = 'bzrv-quiz-head';
    // 呈报#54（R4）：题头 📝 退役 → lucide file-text（uiIconSpan 经 setIcon 兑现；
    // 全站 emoji 清零收尾）。笔记名与题号文本不变。
    header.appendChild(uiIconSpan('file-text', 'bzrv-quiz-note-ic'));
    const title = createSpan();
    title.className = 'bzrv-quiz-title';
    // 使用固定的总题数 this.totalQuestions；题号 = 已消费题数 + 1：
    // ticket 141：答对/答错均 splice 出当前题（答错仅移出本轮会话，不落盘删除），
    // 已消费数 = totalQuestions - 剩余长度——不依赖 correct/wrong 计数（ticket 098 已修复多选计数，此处仍以剩余长度为准更稳）
    // ticket 099：notePath 判空降级（待重做队列曾缺 notePath → q.notePath!.split 崩溃）
    const noteName = q.notePath ? q.notePath.split('/').pop()!.replace('.md', '') : '';
    const doneCount = this.totalQuestions - this.currentQuestions.length;
    title.textContent = noteName ? `${noteName} (${doneCount + 1}/${this.totalQuestions})` : `(${doneCount + 1}/${this.totalQuestions})`;
    header.appendChild(title);
    // ticket 156：头部对错计数删除（用户拍板去掉右上角 ✅/❌ 统计；结算面板统计保留）
    popup.appendChild(header);

    // 题目
    const questionDiv = createDiv();
    questionDiv.className = 'bzrv-quiz-question';
    questionDiv.textContent = q.question;
    popup.appendChild(questionDiv);

    // 选项容器
    const optionsContainer = createDiv();
    optionsContainer.className = 'bzrv-quiz-options';
    const selectedIndices = new Set<number>();
    const answeredRef = { value: false };

    const optionElements = this._buildOptionButtons(q, answeredRef, selectedIndices, optionsContainer);
    optionElements.forEach((el) => optionsContainer.appendChild(el));
    // ticket 098：提交按钮位于选项下方（暂存按钮在选项之后补挂，原 append 顺序在选项上方）
    if (this._pendingSubmitBtn) {
      optionsContainer.appendChild(this._pendingSubmitBtn);
      this._pendingSubmitBtn = null;
    }
    popup.appendChild(optionsContainer);

    /* 解析块：先建好挂着，答完再填内容并亮出来（answers 前不能泄题）。
       挂在选项容器里（选项之后、末尾），这样答错时补挂的「下一题」按钮排在它下面，
       阅读顺序是「选项 → 为什么 → 继续」。 */
    const explainEl = createDiv();
    explainEl.className = 'bzrv-quiz-explain';
    explainEl.hidden = true;
    optionsContainer.appendChild(explainEl);
    this._explainEl = explainEl;

    mask.appendChild(popup);
    markOwned(mask);
    document.body.appendChild(mask);
    // R4：题头/选项的 lucide 占位统一兑现（本弹窗此前无图标消费）
    mountIcons(popup);
    motionQuizCard(popup); // 题干俯揭示题+选项接力（每题一演，换题即重开）
    // U5/C7：句柄存实例字段（_teardownModal 显式注销，消 N 题层累积）；id 归 `bz-<域>` 约定
    this._escHandle = escManager.register('bz-review-quiz', {
      isVisible: () => !!(this.mask && this.mask.isConnected),
      close: () => this.finishQuiz(),
    });
    this._bindKeyboard();
    // 点遮罩关闭：手势配对判据（core/mask-dismiss）——跨元素松手不算点击
    bindMaskDismiss(mask, () => this.finishQuiz());
  }

  /**
   * ticket 141：做题键盘快捷键（1-4/A-D 选择、Enter 提交/下一题）。
   * review 第 5 条（2026-12-24）：原来焦点落在任何 BUTTON 上就整段放行——做题练习里用鼠标
   * 点过选项 / 提交 / 下一题后焦点留在按钮上，1-4/A-D/Enter 全失效。现在只有「弹窗外」的
   * 按钮（比如放弃确认框）交还原生；题面弹窗里的按钮由本路由接管：
   *  - 1-4 / A-D 照常选选项（已答的选项带 disabled 类，不会重复作答）；
   *  - Enter 优先点「提交」再点「下一题」并 preventDefault，避免原生 click 又去点回
   *    当前聚焦的选项（多选会被取消选中）或双触发提交。
   * 输入框 / 文本域 / 可编辑区仍不劫持；ESC 不在此处理（escManager 层级）。
   */
  private _bindKeyboard(): void {
    this._unbindKeyboard();
    this._keyHandler = (e: KeyboardEvent) => {
      // U1：放弃确认框在途 → 键盘不穿透题面（Enter/1-4/A-D 一律忽略，确认框按钮走原生焦点）
      if (this.confirming) return;
      if (!this.mask || !this.mask.isConnected) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const isButton = !!target && target.tagName === 'BUTTON';
      const inPopup = !!(isButton && target && this.popup?.contains(target));
      if (isButton && !inPopup) return;
      const clickIfReady = (sel: string): boolean => {
        const el = this.popup?.querySelector<HTMLButtonElement>(sel);
        if (!el || el.disabled) return false;
        el.click();
        return true;
      };
      const keys = ['1', '2', '3', '4'];
      const letters = ['a', 'b', 'c', 'd'];
      const key = e.key.toLowerCase();
      const idx = keys.includes(key) ? keys.indexOf(key) : letters.indexOf(key);
      if (idx >= 0 && idx <= 3) {
        if (inPopup) e.preventDefault();
        const btn = this.popup?.querySelector<HTMLElement>(`.quiz-option-btn[data-index="${idx}"]`);
        if (btn && !btn.classList.contains('disabled')) btn.click();
        return;
      }
      if (e.key === 'Enter') {
        // 提交优先 → 下一题；两个都点不到（如单选未选）才放行原生行为
        if (clickIfReady('.quiz-submit-btn') || clickIfReady('.quiz-next-btn')) e.preventDefault();
      }
    };
    document.addEventListener('keydown', this._keyHandler);
  }

  private _unbindKeyboard(): void {
    if (this._keyHandler) {
      document.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    }
  }

  /** ticket 156：清除答对自动跳题延时（换题/结算/强制关闭时防迟到渲染） */
  private _clearJumpTimer(): void {
    if (this._jumpTimer) {
      window.clearTimeout(this._jumpTimer);
      this._jumpTimer = null;
    }
  }

  /** 选项按钮组构建与答题逻辑（renderModal 拆分）：单选即点即判 / 多选切换 + 提交 */
  _buildOptionButtons(q: QuizQuestion, answeredRef: { value: boolean }, selectedIndices: Set<number>, optionsContainer: HTMLElement): HTMLElement[] {
    const isSingle = q.correctIndices.length === 1;
    const app = getApp();

    const optionElements = q.options.map((opt, idx) => {
      const btn = createEl('button');
      btn.className = 'quiz-option-btn';
      // 清理选项文本，避免重复前缀
      const cleanText = cleanOptionText(opt);
      // 呈报#54（R4）：✔️ 退役 → lucide check 占位（renderModal 尾部 mountIcons 兑现）
      const label = String.fromCharCode(65 + idx);
      setMarkup(btn, `<span>${label}.</span><span class="bzrv-quiz-option-text">${escapeHtml(cleanText)}</span><span class="check-mark">${iconSpan('check')}</span>`);
      btn.dataset.index = String(idx);

      btn.onclick = () => {
        if (answeredRef.value) return;

        if (isSingle) {
          answeredRef.value = true;
          optionElements.forEach((b) => b.classList.add('disabled'));
          const isCorrect = gradeQuizPick([idx], q.correctIndices);
          this._showExplain(q);

          if (isCorrect) {
            // 答对（ticket 153）：亮出正确选项，持久化成功后自动进入下一题（不再挂「下一题」按钮）
            optionElements.forEach((b, i) => {
              if (i === q.correctIndices[0]) b.classList.add('correct');
            });
            const p = quizPopupEl();
            if (p) motionQuizJudge(p, true);
            this._answerCorrect(q, app, () => {
              answeredRef.value = false;
              // U建5：恢复作答态须同时熄掉正确项高亮——不亮答案，可无痕重答
              optionElements.forEach((b) => b.classList.remove('disabled', 'correct'));
            }, optionsContainer);
          } else {
            // 答错：显示正确答案，仅移出本轮会话（不落盘删除，留给重做队列），「下一题」按钮继续
            this.wrongCount++;
            this.currentQuestions.splice(this.currentIndex, 1);
            optionElements.forEach((b, i) => {
              if (i === q.correctIndices[0]) b.classList.add('correct');
              if (i === idx) b.classList.add('wrong');
            });
            const p = quizPopupEl();
            if (p) motionQuizJudge(p, false);
            this.addNextButton(optionsContainer);
          }
        } else {
          // 多选：切换选中
          if (selectedIndices.has(idx)) {
            selectedIndices.delete(idx);
            btn.classList.remove('selected');
          } else {
            selectedIndices.add(idx);
            btn.classList.add('selected');
          }
        }
      };
      return btn;
    });
    // 多选时添加提交按钮
    if (!isSingle) {
      const submitBtn = createEl('button');
      submitBtn.className = 'quiz-submit-btn';
      submitBtn.textContent = t('qs.submit');
      submitBtn.onclick = () => {
        if (answeredRef.value) return;
        if (selectedIndices.size === 0) {
          notice(t('qs.pickOne'), 'warning'); // ticket 15：多选零选择提示
          return;
        }
        answeredRef.value = true;
        submitBtn.disabled = true;
        this._showExplain(q);
        const selected = Array.from(selectedIndices).sort();
        const correct = q.correctIndices.slice().sort();
        const isCorrect = gradeQuizPick(selected, correct);

        optionElements.forEach((b, i) => {
          b.classList.add('disabled');
          if (correct.includes(i)) b.classList.add('correct'); // ✅ 正确选项变绿
          else if (selectedIndices.has(i) && !isCorrect) b.classList.add('wrong'); // ❌ 错误选中变红
        });

        if (isCorrect) {
          // ticket 098（ADR-0044）：多选计数 bug 解冻——答对也递增 correctCount（唯一破铁律 1 项；
          // 递增时机在 _answerCorrect 持久化成功后，失败恢复作答态不重复计）
          // ticket 153：答对自动进入下一题（不再挂「下一题」按钮，持久化成功后自动跳）
          const p = quizPopupEl();
          if (p) motionQuizJudge(p, true);
          this._answerCorrect(q, app, () => {
            answeredRef.value = false;
            submitBtn.disabled = false;
            // U建5：同单选——恢复作答态清正确项高亮（多选同病灶，一并收口）
            optionElements.forEach((b) => b.classList.remove('disabled', 'correct'));
          }, optionsContainer);
        } else {
          // 答错：同单选——仅移出本轮会话（不落盘删除），「下一题」按钮继续
          this.wrongCount++;
          this.currentQuestions.splice(this.currentIndex, 1);
          const p = quizPopupEl();
          if (p) motionQuizJudge(p, false);
          this.addNextButton(optionsContainer);
        }
      };
      this._pendingSubmitBtn = submitBtn; // 由 renderModal 在选项之后补挂（ticket 098）
    }

    return optionElements;
  }

  /** 答对公共链路（ticket 141 重构）：稳定定位删题 → 计数 → splice 出当前题 → 自动进入下一题。
   *  删除按题目内容在存储数组定位（P0-2），不再依赖会话期 _index 快照；
   *  持久化成功后才计数并跳题（P2：失败恢复作答态时不重复计数），失败通知并恢复作答状态；
   *  ticket 153：答对自动跳下一题（答对不出现「下一题」按钮，答错才由用户点按）；
   *  ticket 156：跳题延后 0.8s——亮绿正确选项让用户看到反馈再进入下一题；
   *  **有解析时不自动跳**（2026-11-13 真机）：0.8 秒读不完一段解析，答对的题反而
   *  永远看不到「为什么对」——那正是解析存在的意义。改挂「下一题」，节奏交给用户。
   *  延时期间放弃做题/强制关闭 → 清除延时（回调内再校验会话态，防迟到渲染僵尸弹窗）。 */
  private _answerCorrect(q: QuizQuestion, app: App, onFailRestore: () => void, optionsContainer: HTMLElement): void {
    const hasExplain = String(q.explain ?? '').trim().length > 0;
    /* 缺 notePath（如卡片题库来源的题）时不能落盘删除，但答对的计数与跳题照常走——
       原先 q.notePath! 非空断言在这种题上会崩或删错文件。与 showQuestion 的判空降级同口径。 */
    const notePath = String(q.notePath ?? '').trim();
    if (!notePath) {
      this.correctCount++;
      this.currentQuestions.splice(this.currentIndex, 1);
      if (hasExplain) this.addNextButton(optionsContainer);
      else {
        this._clearJumpTimer();
        this._jumpTimer = window.setTimeout(() => {
          this._jumpTimer = null;
          if (this._sessionActive) this.showQuestion();
        }, CORRECT_JUMP_DELAY_MS);
      }
      return;
    }
    // 选项可能被「打乱选项顺序」重排过：删题要拿原题（options / correctIndices 原样）去匹配
    const src = originOfQuestion(q);
    this.manager
      .removeQuestion(app, notePath, { question: src.question, options: src.options, correctIndices: src.correctIndices })
      .then(() => {
        this.correctCount++;
        this.currentQuestions.splice(this.currentIndex, 1);
        if (hasExplain) {
          this.addNextButton(optionsContainer);
          return;
        }
        this._clearJumpTimer();
        this._jumpTimer = window.setTimeout(() => {
          this._jumpTimer = null;
          if (!this._sessionActive) return;
          this.showQuestion();
        }, CORRECT_JUMP_DELAY_MS);
      })
      .catch((e) => {
        // C9：错误文案走 core 单源（不再手拼「X失败：msg，请重试」）
        notifyActionError(e, t('qs.deleteQuestion'));
        onFailRestore();
      });
  }

  /** 汇总本轮做题统计（showQuestion 完题 / finishQuiz 共用） */
  private _buildResults(): QuizReviewResults {
    const total = this.correctCount + this.wrongCount;
    return {
      correct: this.correctCount,
      wrong: this.wrongCount,
      total,
      accuracy: total > 0 ? Math.round((this.correctCount / total) * 100) : 0,
    };
  }

  /** 渲染单题（源码 L679-697 逐字） */
  showQuestion(): void {
    if (this.currentIndex >= this.currentQuestions.length) {
      // 做完了：只回调，不关闭弹窗（由调用方决定何时关闭）
      if (this.onComplete) {
        const cb = this.onComplete;
        this.onComplete = null;
        cb(this._buildResults());
      }
      return;
    }
    this.renderModal(this.currentQuestions[this.currentIndex]);
  }

  /**
   * 辅助：添加「下一题」按钮（ticket 153：仅答错时出现——答对自动进入下一题，无需按钮；
   * 答错由用户点按进入下一题）。
   */
  addNextButton(popup: HTMLElement): void {
    const oldBtn = popup.querySelector('.quiz-next-btn');
    if (oldBtn) oldBtn.remove();
    const nextBtn = createEl('button');
    nextBtn.className = 'quiz-next-btn';
    nextBtn.textContent = t('qs.next');
    nextBtn.onclick = () => {
      this.showQuestion();
    };
    popup.appendChild(nextBtn);
  }

  /** 仅拆除弹窗 DOM（换题/结果卡等内部过渡用，不走结算语义；连带注销键盘监听与 ESC 层） */
  private _teardownModal(): void {
    this._unbindKeyboard();
    // U5/C7：显式注销 ESC 层——换题每题注册一次，不注销则层随题数在栈中累积
    this._escHandle?.unregister();
    this._escHandle = null;
    this._explainEl = null;
    if (this.mask && this.mask.parentNode) this.mask.remove();
    this.mask = null;
    this.popup = null;
  }

  /** 答完亮出解析（模型没给就不占位，不显示空行） */
  private _showExplain(q: QuizQuestion): void {
    const el = this._explainEl;
    if (!el) return;
    const text = String(q.explain ?? '').trim();
    if (!text) return;
    el.textContent = text;
    el.hidden = false;
  }

  /**
   * 点遮罩 / ESC（ticket 141：纯复习会话语义，原「普通模式直接关窗」分支随模式删除）。
   * 答题中途（回调未消费）→ 先确认「放弃本次做题？」，确认才按既有语义结算；
   * 结果卡阶段（回调已消费，复习域驱动下一步）→ 忽略，防止中途拆 DOM 令复习循环 Promise 悬挂。
   */
  finishQuiz(): void {
    if (!this._sessionActive || !this.onComplete) return;
    // U1：确认框在途防重入（连点遮罩/ESC 不再重开第二个确认框）
    if (this.confirming) return;
    this.confirming = true;
    void openFlowDialog({
      title: t('qs.abandonTitle'),
      message: t('qs.abandonBody'),
      /* 标准双动作右侧恒为主按钮：原来「放弃」顶着品牌色高亮、最该点的「继续做题」是灰字
         （主次颠倒）。对调语义页——左「放弃」次要，右「继续做题」主按钮并默认聚焦。
         刻意不标 danger（issue 291 评审）：同 sprint.requestQuit —— 丢弃的是本轮未答的
         临时状态，已答题目照常结算评级，不删任何持久化数据。 */
      actions: [
        { label: t('qs.abandon'), value: 'quit' },
        { label: t('qs.continue'), value: 'cancel' },
      ],
    }).then((v) => {
      this.confirming = false; // U1：settle 复位（取消/确认都走这里）
      if (v !== 'quit') return;
      this._clearJumpTimer();
      const cb = this.onComplete;
      this.onComplete = null;
      this._sessionActive = false;
      if (cb) cb(this._buildResults()); // total=0 按 ADR-0044 评 again 属既定语义
      this._teardownModal();
    });
  }

  /** 强制关闭（复习域契约调用，如结果卡「复习此笔记」）：回调防御性结算，避免外层 Promise 悬挂 */
  close(): void {
    this._clearJumpTimer();
    const cb = this.onComplete;
    this.onComplete = null;
    this._sessionActive = false;
    if (cb) cb(this._buildResults());
    this._teardownModal();
  }

  get manager(): QuizManager {
    if (!this._manager) this._manager = new QuizManager();
    return this._manager;
  }
  private _manager: QuizManager | null = null;
}

/** 模块单例（复习域经此联动，对齐源码 window.__quiz） */
export const quizUI = new QuizMasterUI();
