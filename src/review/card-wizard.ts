/* ============================================================
 * bz · 统一制卡流程（review/card-wizard.ts）
 *
 * 2026-11-21 用户拍板：**整个插件只有这一套制卡界面**。
 * 以前 bz-reader 里一套（卡片网格 + 确认题面），bz-review 里一套（列表弹窗、
 * 选完直接进计划），同一件事两种界面，且后者连题面都不给看。现在流程住在
 * Review：Reader 只负责挑内容，把 sources 交过来。
 *
 * 四步，一屏到底：
 *   1. 选一种复习方式（全文回忆 / 抽认卡 / 做题 / 挖空）；
 *   2. AI 出第一遍题面（加载态就在这一屏，不另开弹窗）；
 *   3. 确认题面：抽认卡改问句、做题删补题、**挖空用鼠标拖选**；
 *   4. 确认才入库，取消一个字节不写。
 *
 * 三条硬口径：
 *   · 换方式 / 重新出题时先清空旧草稿——上一轮的内容不许在加载时闪出来；
 *   · 生成期间「返回」禁用，关窗即丢弃在途结果（不写盘、不弹已加入）；
 *   · 点遮罩与 ESC 都不关：只有右上角 ✕ 与底部按钮能结束，防误触丢题面。
 * ============================================================ */
import { Platform, TFile, type App } from 'obsidian';
import { notice } from '../core/notice';
import { uiModal } from '../core/ui/modal';
import { mountIcons } from '../core/ui';
import { confirmDiscard } from '../core/flow-dialog';
import { getSettings, saveSettings } from '../core/settings-provider';
import { t } from '../i18n';
import { aiReadyOrGuide } from './ai-guide';
import {
  generateCardContent,
  safeMakeAI,
  type CardContentDraft,
  type CardPrepareContext,
} from './card-ai';
import { defaultCardMethod } from './card-mode';
import { generateOneQuizQuestion, QUIZ_OPTIONS_MIN, QUIZ_OPTIONS_MAX } from './card-quiz';
import { isManualCardKey } from './manual-card';
import { labelOfUri, openCardOrigin, openLinkOf, originOfCard, pdfPageOf } from './card-origin';
import { ruleCloze } from './cloze';
import { paraTextLength, textOffsetIn } from './cloze-dom';
import type { ReviewCard } from './data';
import type { ReviewAddSummary, ReviewCardInput } from './reader-api';
import type { QuizQuestion } from './quiz-core/manager';
import {
  addSpan,
  clozeToRanges,
  rangesToCloze,
  removeRangeFromSpans,
  removeSpan,
  MAX_SPAN,
  type ClozeSpan,
} from './cloze-edit';
import { restoreClozeSpans } from './cloze-restore';
import {
  auditText,
  clipTitle,
  draftToInput,
  groupDraftsByNote,
  markWizardStates,
  modeLabelOf,
  modeNeedsAI,
  plainHeadOf,
  presetModeNote,
  WIZARD_MODES,
  wizardDraftOf,
  wizardDraftToContent,
  type WizardDraft,
  type WizardMode,
  type WizardState,
} from './card-wizard-model';
import { buildModePicker } from './mode-picker';
import { addHappened, addSummaryText } from './add-flow-model';

/** 交给制卡流程的一条内容（Reader 的划线 / 笔记选段都长这样） */
export interface CardWizardSource {
  key: string;
  bookTitle: string;
  chapterTitle?: string;
  text: string;
  /** 只给模型看的正文节选（整篇笔记才有；缺省用 text） */
  aiText?: string;
  comment?: string;
  backlink?: string;
  sourceLabel?: string;
  sourceNote?: { path: string; from: number; to: number };
}

/** 制卡流程需要的数据能力（由 review/index.ts 的门面注入，避免循环依赖） */
export interface CardWizardHost {
  addCards(cards: ReviewCardInput[]): Promise<ReviewAddSummary>;
  statusOf(keys: string[]): Promise<Array<{ path: string; planned: boolean }>>;
  quota(): Promise<{ remaining: number }>;
}

export interface CardWizardOptions {
  sources?: CardWizardSource[];
  /** 异步来源（AI 挑重点 / 读章节）：给了先进加载态，回来再进选方式 */
  load?: () => Promise<CardWizardSource[]>;
  loadingText?: string;
  onAdded?: (res: ReviewAddSummary) => void;
  /** true = 无视「新卡默认方式」，一律先问 */
  forcePick?: boolean;
  /** 改原卡：四选一 → 确认题面 → 写回；不再新增 */
  target?: CardWizardTarget;
  /**
   * 按来源更新（2026-12-04）：笔记 / 书内划线改过之后重新做这张卡。
   * 直接进确认页；挖空旧空位默认不还原，点「保留原挖空」才走映射算法。
   */
  update?: {
    text: string;
    sourceNote?: { path: string; from: number; to: number };
    /** 旧题面 + 旧空位；没有就不显示「保留原挖空」 */
    restore?: { plain: string; spans: ClozeSpan[] };
  };
  /**
   * 编辑原卡：创建面板改原文 → 选一种复习方式（当前方式预选）→ 确认题面。
   *
   * 同一方式直接沿用卡上的题面，不调 AI；换方式才按新方式生成一版。
   * 保存只写回这张卡，排期与复习历史不动。
   */
  edit?: CardWizardEdit;
}

/** 编辑保存时随内容一起交回的来源三件套（清空来源时字段为 undefined） */
export interface WizardDraftSourcePatch {
  backlink?: string;
  sourceLabel?: string;
  sourceNote?: { path: string; from: number; to: number };
}

/** 编辑原卡的接线：草稿来自卡上现成内容，保存时整份写回 */
export interface CardWizardEdit {
  /** 原卡当前方式的题面（已带上创建面板改过的正文 / 想法） */
  draft: WizardDraft;
  /** 换方式时按目标方式生成；同一方式不会被调用 */
  generate(mode: WizardMode): Promise<CardContentDraft | null>;
  apply(draft: CardContentDraft, source?: WizardDraftSourcePatch): Promise<boolean>;
  applied?(): void | Promise<void>;
}

/** 按来源更新 / 改原卡的接线（生成与写盘由 review/index.ts 注入） */
export interface CardWizardTarget {
  /** 原卡当前方式（四选一初始选中） */
  mode: WizardMode;
  generate(mode: WizardMode): Promise<CardWizardRegenDraft | null>;
  apply(entry: CardWizardRegenDraft): Promise<boolean>;
  applied?(): void | Promise<void>;
}

export interface CardWizardRegenDraft {
  /** true = 卡上已有该方式的旧题面，没调模型，只需换方式 */
  reused: boolean;
  draft: CardContentDraft;
  /** true = 没配 AI / 生成失败，退回旧题面 */
  fallback?: boolean;
}

type Step = 'loading' | 'pick' | 'edit' | 'empty';

interface ClozeEditState {
  plain: string;
  spans: ClozeSpan[];
  preview: boolean;
  history: string[];
  msg: string;
  /** 触屏点选的粒度：整词 / 单字 */
  granularity: 'word' | 'char';
}

const STATE_LABEL: Record<WizardState, string> = {
  get new() { return t('wiz.new'); },
  get exists() { return t('wiz.inPlan'); },
  get over() { return t('wiz.overLimit'); },
  get update() { return t('wiz.update'); },
};

function srOnly(text: string): HTMLElement {
  return createSpan({ cls: 'bzrv-sr-only', text });
}

function sourceTextChars(s: CardWizardSource): number {
  /* 按「模型会读多少」算：整篇笔记卡上存全文，但出题只用 aiText 那一段，
     预估字数拿全文算会把几百字说成几千字。 */
  const body = s.aiText ?? s.text;
  return Array.from(String(body ?? '')).length + Array.from(String(s.comment ?? '')).length;
}

interface SourceOption {
  kind: 'file' | 'heading' | 'block' | 'pdf' | 'url';
  label: string;
  hint: string;
  path?: string;
  subpath?: string;
  url?: string;
}

export function openCardWizard(app: App, host: CardWizardHost, opts: CardWizardOptions): void {
  new CardWizard(app, host, opts).open();
}

class CardWizard {
  private app: App;
  private host: CardWizardHost;
  private opts: CardWizardOptions;

  private root: HTMLElement;
  private closeModal: (() => void) | null = null;

  private step: Step = 'pick';
  private mode: WizardMode;
  private sources: CardWizardSource[] = [];
  private existing = new Set<string>();
  private quotaRemaining = Infinity;
  private skipped = 0;

  private drafts: WizardDraft[] = [];
  private states: WizardState[] = [];
  private clozeStates = new Map<string, ClozeEditState>();

  private busy = false;
  private generating = false;
  private genDone = 0;
  private fillIndex = -1;
  /** 正在走 AI「生成 / 重新生成」的那张草稿下标（-1 = 空闲）；按钮 loading 态按它判定 */
  private regenIndex = -1;
  private remember = false;
  /** 这一屏确认页是因为「新卡默认方式」直接进来的（不是用户在方式屏点的） */
  private presetMode: WizardMode | null = null;
  /** 批量审核进度：真的滚到过视口的卡（按 key 记，重画不丢） */
  private auditSeen = new Set<string>();
  /** 批量分组折叠状态（按分组 key 记；重画不丢，折叠不重建父视图、不顶滚动条） */
  private collapsed = new Set<string>();
  private auditObserver: IntersectionObserver | null = null;
  private auditEl: HTMLElement | null = null;
  /** 确认页草稿列表的自动加载实例；整屏重画前销毁 */
  private autos: { destroy: () => void }[] = [];
  private cancelled = false;
  private closed = false;
  /** 正在改来源的草稿（显示输入框而不是 chip）；点「更换」进来 */
  private sourceEdit = new Set<string>();
  private sourcePop: HTMLElement | null = null;
  private sourcePopFor: HTMLInputElement | null = null;
  private sourcePopOff: (() => void) | null = null;
  private sourceActive = 0;
  /** 全库来源候选：一次弹窗里按键不该反复扫库+排序，缓存 8 秒 */
  private sourceFileCache: { at: number; files: TFile[] } | null = null;
  /** 挖空卡的滚动位置（点词会重画这一屏） */
  private clozeScroll = new Map<string, number>();
  private pickerScroll = new Map<string, number>();
  private errorText = '';
  private listScroll = 0;
  /** 补完一道题要把它滚进视野（增强 3） */
  private pendingScrollKey = '';

  constructor(app: App, host: CardWizardHost, opts: CardWizardOptions) {
    this.app = app;
    this.host = host;
    this.opts = opts;
    if (opts.edit) {
      this.mode = opts.edit.draft.mode;
    } else if (opts.target) {
      this.mode = opts.target.mode;
    } else {
      const preset = defaultCardMethod(getSettings());
      this.mode = preset && (WIZARD_MODES as readonly string[]).includes(preset)
        ? (preset as WizardMode)
        : 'flashcard';
    }
  }

  open(): void {
    const content = createDiv({ cls: 'bzrv-wiz' + (this.touchUI() ? ' is-touch' : '') });
    this.root = content;
    const { close } = uiModal({
      content,
      size: 'lg',
      className: 'bzrv-wiz-popup',
      /* 点遮罩 / ESC 不再「一律关死」也不能直接关：有已生成或已填写的内容时
         先问一句（2026-12-04 用户口径——所有 Review 输入窗统一这个机制）。 */
      closable: true,
      head: false,
      requestClose: () => this.requestClose(),
      onClose: () => { this.closed = true; this.cancelled = true; },
    });
    this.closeModal = close;

    this.render();
    if (this.opts.load) void this.loadSources();
    else void this.setSources(this.opts.sources ?? []);
  }

  /* ── 数据准备 ─────────────────────────────────────────── */

  private async loadSources(): Promise<void> {
    this.step = 'loading';
    this.render();
    let list: CardWizardSource[] = [];
    try {
      list = (await this.opts.load!()) ?? [];
    } catch {
      if (this.closed) return;
      this.errorText = t('wiz.pickError');
      this.step = 'empty';
      this.render();
      return;
    }
    if (this.closed) return;
    await this.setSources(list);
  }

  private async setSources(raw: CardWizardSource[]): Promise<void> {
    const clean = (Array.isArray(raw) ? raw : []).filter((s) => String(s?.text ?? '').trim());
    if (!clean.length) {
      this.step = 'empty';
      this.render();
      return;
    }
    if (this.opts.edit) {
      /* 编辑：先回到「选一种复习方式」。当前方式预选；同一方式点下一步
         直接摆出卡上题面，换方式才生成。 */
      this.sources = clean;
      const first = clean[0];
      const base = this.opts.edit.draft;
      base.key = first.key;
      base.bookTitle = first.bookTitle;
      base.text = first.text;
      if (first.comment != null) base.comment = first.comment;
      this.mode = base.mode;
      this.drafts = [base];
      this.states = ['update'];
      this.step = 'pick';
      this.render();
      return;
    }
    if (this.opts.target) {
      /* 改原卡：这条本来就在计划里，不做查重与额度判断，直接进四选一 */
      this.sources = clean;
      /* 按来源更新不需要再选方式：直接进挖空确认页（默认不还原旧空位） */
      if (this.opts.update) {
        void this.generateAll();
        return;
      }
      this.step = 'pick';
      this.render();
      return;
    }
    try {
      const rows = await this.host.statusOf(clean.map((s) => s.key));
      this.existing = new Set(rows.filter((r) => r.planned).map((r) => r.path));
      const quota = await this.host.quota();
      this.quotaRemaining = Number.isFinite(quota.remaining) ? quota.remaining : Infinity;
    } catch {
      this.existing = new Set();
      this.quotaRemaining = Infinity;
    }
    if (this.closed) return;

    const kept = clean.filter((s) => !this.existing.has(s.key));
    this.skipped = clean.length - kept.length;
    this.sources = kept;
    if (!kept.length) {
      this.step = 'empty';
      this.render();
      return;
    }

    const preset = this.opts.forcePick ? null : defaultCardMethod(getSettings());
    if (preset && (WIZARD_MODES as readonly string[]).includes(preset)) {
      /* 只跳过「选方式」：题面照样生成、照样停在确认页等用户审 */
      this.mode = preset as WizardMode;
      this.presetMode = this.mode;
      this.render();
      void this.generateAll();
      return;
    }
    this.step = 'pick';
    this.render();
  }

  /* ── 渲染骨架 ─────────────────────────────────────────── */

  private render(): void {
    this.closeSourcePop();
    /* 整屏重画：旧的观察者盯着已经拆掉的节点，先收掉 */
    for (const a of this.autos) a.destroy();
    this.autos = [];
    this.auditObserver?.disconnect();
    this.auditObserver = null;
    const oldList = this.root.querySelector<HTMLElement>('.bzrv-wiz-list');
    if (oldList) this.listScroll = oldList.scrollTop;
    /* 点词会整屏重画：记住每张挖空卡自己的滚动位置，别让长文跳回顶部 */
    this.root.querySelectorAll<HTMLElement>('.bzrv-wiz-cloze-src').forEach((el) => {
      const key = el.dataset.key;
      if (key) this.clozeScroll.set(key, el.scrollTop);
    });
    this.root.querySelectorAll<HTMLElement>('.bzrv-wiz-picker-list').forEach((el) => {
      const key = el.dataset.key;
      if (key) this.pickerScroll.set(key, el.scrollTop);
    });
    this.root.empty();
    this.root.appendChild(this.renderHead());
    const body = this.root.createDiv({ cls: 'bzrv-wiz-body' });
    if (this.step === 'loading') this.renderLoading(body);
    else if (this.step === 'pick') this.renderPick(body);
    else if (this.step === 'edit') this.renderEdit(body);
    else this.renderEmpty(body);
    this.root.appendChild(this.renderFoot());

    if (this.step === 'edit') {
      window.requestAnimationFrame(() => {
        const list = this.root.querySelector<HTMLElement>('.bzrv-wiz-list');
        if (list) list.scrollTop = this.listScroll;
        this.root.querySelectorAll<HTMLElement>('.bzrv-wiz-cloze-src').forEach((el) => {
          const key = el.dataset.key;
          const top = key ? this.clozeScroll.get(key) : undefined;
          if (top != null) el.scrollTop = top;
        });
        this.root.querySelectorAll<HTMLElement>('.bzrv-wiz-picker-list').forEach((el) => {
          const key = el.dataset.key;
          const top = key ? this.pickerScroll.get(key) : undefined;
          if (top != null) el.scrollTop = top;
        });
        const fresh = this.root.querySelector<HTMLElement>('[data-newq="1"]');
        if (fresh) {
          fresh.scrollIntoView({ block: 'nearest' });
          this.pendingScrollKey = '';
        }
      });
    }
  }

  private titleOf(): string {
    if (this.step === 'edit') {
      if (this.opts.update) return t('upd.title');
      return t('wiz.confirmTitle');
    }
    if (this.step === 'empty') return t('wiz.nothing');
    if (this.step === 'loading') return t('wiz.picking');
    if (this.opts.update) return t('upd.pickTitle');
    return this.opts.target ? t('ui.regenTitle') : t('wiz.chooseMode');
  }

  private renderHead(): HTMLElement {
    const head = createDiv({ cls: 'bzrv-wiz-head' });
    head.createDiv({ cls: 'bzrv-wiz-title', text: this.titleOf() });
    const x = head.createEl('button', { cls: 'bzrv-wiz-x' });
    x.type = 'button';
    x.appendChild(srOnly(t('common.close')));
    x.createSpan({ text: '✕' });
    x.addEventListener('click', () => this.requestClose());
    return head;
  }

  private renderFoot(): HTMLElement {
    const foot = createDiv({ cls: 'bzrv-wiz-foot' });
    const add = (label: string, cta: boolean, fn: () => void, disabled = false): HTMLButtonElement => {
      const b = foot.createEl('button', { cls: 'bzrv-wiz-btn' + (cta ? ' is-cta' : ''), text: label });
      b.type = 'button';
      b.disabled = disabled;
      b.addEventListener('click', fn);
      return b;
    };

    if (this.step === 'loading') {
      add(t('common.cancel'), false, () => this.close());
      return foot;
    }
    if (this.step === 'empty') {
      add(t('common.close'), true, () => this.close());
      return foot;
    }
    if (this.step === 'pick') {
      add(t('common.cancel'), false, () => (this.opts.edit ? this.requestClose() : this.close()));
      add(t('wiz.next'), true, () => void this.beginGeneration(), this.busy);
      return foot;
    }

    if (this.opts.update) {
      /* 按来源更新没有「上一步」：回去就是方式四选一，容易误切方式把挖空弄丢 */
      add(t('common.cancel'), false, () => this.close(), this.busy);
    } else if (this.opts.edit) {
      /* 编辑：确认页可以退回方式页换一种复习方式，再回来保存 */
      add(t('wiz.back'), false, () => {
        if (this.busy) return;
        this.presetMode = null;
        this.drafts = this.opts.edit ? [this.opts.edit.draft] : [];
        this.states = [];
        this.clozeStates.clear();
        this.step = 'pick';
        this.render();
      }, this.busy);
      add(t('wiz.editSave'), true, () => void this.submit(), this.busy || !this.drafts.length);
      return foot;
    } else {
      add(t('wiz.back'), false, () => {
        if (this.busy) return;
        this.step = 'pick';
        this.presetMode = null;
        this.drafts = [];
        this.states = [];
        this.clozeStates.clear();
        this.render();
      }, this.busy);
    }
    const n = this.drafts.length;
    add(
      this.opts.update ? t('upd.save') : this.opts.target ? t('cardflow.confirm') : t('wiz.addN', { n }),
      true,
      () => void this.submit(),
      this.busy || !n,
    );
    return foot;
  }

  private renderLoading(body: HTMLElement): void {
    body.createEl('p', { cls: 'bzrv-wiz-lead', text: t('wiz.pickHint') });
    const row = body.createDiv({ cls: 'bzrv-wiz-loading' });
    row.createDiv({ cls: 'bzrv-wiz-spinner' });
    row.createSpan({ text: this.opts.loadingText || t('wiz.pickingBody') });
  }

  private renderPick(body: HTMLElement): void {
    body.createEl('p', {
      cls: 'bzrv-wiz-lead',
      text: this.opts.edit
        ? t('wiz.editModeHint')
        : (this.opts.update
          ? t('upd.pickHint')
          : (this.opts.target ? t('ui.regenBody') : t('wiz.modeHint'))),
    });
    if (this.skipped > 0) {
      body.createDiv({
        cls: 'bzrv-wiz-note',
        text: t('wiz.skippedN', { n: this.skipped }),
      });
    }

    const chars = this.sources.reduce((n, s) => n + sourceTextChars(s), 0);
    /* 2026-12-13：关掉「制卡默认使用 AI」后，新建卡一进来就是手写，
       方式屏不该再挂「预计发送 N 字」；点名的「重新生成」仍会发，照常显示。 */
    const aiEnabled = this.opts.target ? true : getSettings().aiCardDefault !== false;
    const picker = buildModePicker({ mode: this.mode, estimatedChars: chars, aiEnabled });
    picker.root.dataset.picker = 'add';
    picker.root.addEventListener('click', () => { this.mode = picker.getMode(); });
    body.appendChild(picker.root);

    if (this.opts.target || this.opts.edit) return;
    const remember = body.createEl('label', { cls: 'bzrv-wiz-remember' });
    const box = remember.createEl('input');
    box.type = 'checkbox';
    box.checked = this.remember;
    box.addEventListener('change', () => { this.remember = box.checked; });
    const text = remember.createDiv({ cls: 'bzrv-wiz-remember-text' });
    text.createEl('b', { text: t('wiz.rememberMode') });
    text.createEl('small', { text: t('wiz.rememberHint') });
  }

  private renderEmpty(body: HTMLElement): void {
    const text = this.errorText
      || (this.skipped > 0
        ? t('wiz.allSkipped', { n: this.skipped })
        : t('wiz.nothingHint'));
    body.createEl('p', { cls: 'bzrv-wiz-lead', text });
  }

  private renderEdit(body: HTMLElement): void {
    body.createEl('p', {
      cls: 'bzrv-wiz-lead',
      text: this.opts.update
        ? (this.mode === 'cloze' ? t('upd.lead') : t('upd.leadText'))
        : (this.opts.edit ? t('wiz.editLead') : (this.opts.target ? t('wiz.updateHint') : t('wiz.confirmHint'))),
    });
    if (this.presetMode && this.step === 'edit') {
      body.createDiv({
        cls: 'bzrv-wiz-note',
        text: presetModeNote(modeLabelOf(this.presetMode), this.sources.length),
      });
    }

    if (this.generating) {
      const bar = body.createDiv({ cls: 'bzrv-wiz-genbar' });
      bar.createDiv({ cls: 'bzrv-wiz-spinner' });
      bar.createSpan({ cls: 'bzrv-wiz-genbar-text', text: this.progressText() });
    }

    /* 一次审好几张时给个进度：只有真的滚到过这张才算看过 */
    this.auditEl = this.drafts.length > 1
      ? body.createDiv({ cls: 'bzrv-wiz-audit', text: auditText(this.drafts.length, this.auditSeen.size) })
      : null;

    const list = body.createDiv({ cls: 'bzrv-wiz-list' });
    /* 生成中不画任何旧草稿：换方式时上一轮的内容不许在这里闪一下 */
    if (!this.generating) {
      /* 批量按来源笔记分组折叠：折叠只切本组 body 的显隐，不重建父视图、不顶滚动条 */
      const groups = groupDraftsByNote(this.drafts);
      for (const g of groups) {
        const section = list.createDiv({ cls: 'bzrv-wiz-group' });
        section.dataset.group = g.key;
        const collapsed = this.collapsed.has(g.key);
        const head = section.createDiv({ cls: 'bzrv-wiz-group-head' });
        head.createSpan({ cls: 'bzrv-wiz-group-arrow', text: collapsed ? '▸' : '▾' });
        if (g.title) {
          head.createSpan({ cls: 'bzrv-wiz-group-title', text: g.title });
        }
        head.createSpan({ cls: 'bzrv-wiz-group-count', text: String(g.drafts.length) });
        head.addEventListener('click', () => this.toggleGroup(g.key));
        const groupBody = section.createDiv({ cls: 'bzrv-wiz-group-body' + (collapsed ? ' is-collapsed' : '') });
        g.drafts.forEach((d) => {
          const idx = this.drafts.indexOf(d);
          groupBody.appendChild(this.renderCard(d, idx));
        });
      }
      this.watchAudit(list);
    }
  }

  /** 折叠 / 展开一组：只切本组 body 的显隐与箭头，不重建父视图、不动其它组与滚动位置 */
  private toggleGroup(key: string): void {
    if (this.collapsed.has(key)) this.collapsed.delete(key);
    else this.collapsed.add(key);
    const section = this.root.querySelector<HTMLElement>(`[data-group="${CSS.escape(key)}"]`);
    if (!section) {
      this.render();
      return;
    }
    const collapsed = this.collapsed.has(key);
    const body = section.querySelector<HTMLElement>('.bzrv-wiz-group-body');
    const arrow = section.querySelector<HTMLElement>('.bzrv-wiz-group-arrow');
    if (body) body.classList.toggle('is-collapsed', collapsed);
    if (arrow) arrow.textContent = collapsed ? '▸' : '▾';
  }

  /** 滚到过的卡记进 auditSeen，进度行跟着改（批量审核时才挂） */
  private watchAudit(list: HTMLElement): void {
    if (!this.auditEl || typeof IntersectionObserver !== 'function') return;
    if (!this.auditObserver) {
      this.auditObserver = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const key = (e.target as HTMLElement).dataset.key;
          if (key) this.auditSeen.add(key);
        }
        if (this.auditEl) this.auditEl.textContent = auditText(this.drafts.length, this.auditSeen.size);
      }, { root: list, threshold: 0.6 });
    }
    list.querySelectorAll<HTMLElement>('.bzrv-wiz-card').forEach((el) => this.auditObserver?.observe(el));
  }

  private progressText(): string {
    return t('wiz.generating', { done: this.genDone, total: Math.max(1, this.sources.length) });
  }

  /* ── 单张卡 ───────────────────────────────────────────── */

  private renderCard(d: WizardDraft, i: number): HTMLElement {
    const box = createDiv({ cls: 'bzrv-wiz-card' });
    box.dataset.key = d.key;
    const head = box.createDiv({ cls: 'bzrv-wiz-card-head' });
    /* 手动卡没有真实出处，bookTitle 只是占位名：标题行整行隐掉，不把「手动创建」当书名显示。 */
    const headTitle = (d.chapterTitle || d.bookTitle || '').trim();
    if (!isManualCardKey(d.key) && headTitle) {
      head.createSpan({
        cls: 'bzrv-wiz-card-title',
        text: `${i + 1}. ${headTitle}`,
      });
    }
    const state = this.states[i] ?? 'new';
    head.createSpan({
      cls: 'bzrv-wiz-tag is-' + state,
      text: STATE_LABEL[state],
    });

    if (d.aiFailed) {
      box.createDiv({
        cls: 'bzrv-wiz-note is-warn',
        text: t('wiz.fallback'),
      });
    }

    const body = box.createDiv({ cls: 'bzrv-wiz-card-body' });

    if (d.mode === 'plain') {
      body.createEl('p', { cls: 'bzrv-wiz-src', text: d.text });
    } else if (d.mode === 'flashcard') {
      const field = body.createDiv({ cls: 'bzrv-wiz-field' });
      field.createSpan({ cls: 'bzrv-wiz-label', text: t('wiz.fieldTitle') });
      const input = field.createEl('input', { cls: 'bzrv-wiz-input' });
      input.type = 'text';
      input.value = d.front;
      input.placeholder = t('wiz.fieldFront');
      input.addEventListener('input', () => { d.front = input.value; });
      const back = body.createDiv({ cls: 'bzrv-wiz-field' });
      back.createSpan({ cls: 'bzrv-wiz-label', text: t('wiz.fieldBody') }).append(srOnly(t('wiz.readonly')));
      back.createDiv({ cls: 'bzrv-wiz-src', text: d.text });
    } else if (d.mode === 'quiz') {
      const field = body.createDiv({ cls: 'bzrv-wiz-field' });
      field.createSpan({ cls: 'bzrv-wiz-label', text: t('wiz.fieldTitle') });
      const input = field.createEl('input', { cls: 'bzrv-wiz-input' });
      input.type = 'text';
      input.value = d.title;
      input.placeholder = t('wiz.batchTitle');
      input.addEventListener('input', () => { d.title = input.value; });

      const qs = body.createDiv({ cls: 'bzrv-wiz-qs' });
      if (!d.questions.length && this.fillIndex !== i) {
        qs.createEl('p', {
          cls: 'bzrv-wiz-empty',
          text: this.opts.edit ? t('wiz.noQuestionEdit') : t('wiz.noQuestion'),
        });
      }
      d.questions.forEach((q, qi) => qs.appendChild(this.renderQuestion(d, qi, q)));
      if (this.fillIndex === i) {
        const busy = qs.createDiv({ cls: 'bzrv-wiz-row-busy' });
        busy.createDiv({ cls: 'bzrv-wiz-spinner' });
        busy.createSpan({ text: t('wiz.addingQuestion') });
      }
      if (this.pendingScrollKey === d.key) qs.lastElementChild?.setAttr('data-newq', '1');
    } else {
      body.appendChild(this.renderCloze(d));
    }

    if (this.showSourceField(d)) body.appendChild(this.renderSourceField(d));
    this.renderTools(body, i);
    return box;
  }


  /** 来源字段出现的场景：编辑原卡、手动卡、单张新卡；「按来源更新」自己就在改来源，不掺一脚 */
  private showSourceField(d: WizardDraft): boolean {
    if (this.opts.target) return false;
    if (this.opts.edit) return true;
    if (isManualCardKey(d.key)) return true;
    return this.sources.length === 1;
  }

  private sourceIcon(name: string): HTMLElement {
    const el = createEl('i', { cls: 'bzrv-ic' });
    el.setAttribute('data-lucide', name);
    return el;
  }

  /** 粘贴链接给人看的名字：外链取站点，obsidian:// 取文件名（PDF 带页码） */
  private sourceUrlLabel(raw: string): string {
    return labelOfUri(raw) || t('wiz.sourceLink');
  }

  private sourceFileList(): TFile[] {
    const now = Date.now();
    if (!this.sourceFileCache || now - this.sourceFileCache.at > 8000) {
      this.sourceFileCache = {
        at: now,
        files: this.app.vault.getFiles()
          .filter((f) => f.extension === 'md' || f.extension === 'pdf')
          .sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0)),
      };
    }
    return this.sourceFileCache.files;
  }

  /**
   * 候选来源：当前笔记的标题 / 块 → 库里最近改过的笔记与 PDF。
   * 输入本身就是 URI 时只给一条「用它」，第三方链接、手动卡都从这走。
   */
  private sourceOptions(query: string, contextPath = ''): SourceOption[] {
    const raw = query.trim();
    if (/^(https?:\/\/|obsidian:\/\/)/i.test(raw)) {
      return [{ kind: 'url', label: this.sourceUrlLabel(raw), hint: t('wiz.sourceLink'), url: raw }];
    }
    const q = raw.toLowerCase();
    const out: SourceOption[] = [];
    /* 标题/块候选跟着「这张卡的原文」走：面板占着主区域时 activeFile 是面板本身，
       拿不到笔记；先认 sourceNote / obsidian://open，再退回当前活动文件。 */
    const notePath = contextPath.trim();
    const byPath = notePath ? this.app.vault.getAbstractFileByPath(notePath) : null;
    const target = byPath instanceof TFile ? byPath : this.app.workspace.getActiveFile();
    if (target) {
      const cache = this.app.metadataCache.getFileCache(target);
      for (const h of (cache?.headings ?? [])
        .filter((x) => !q || x.heading.toLowerCase().includes(q))
        .slice(0, 3)) {
        out.push({
          kind: 'heading',
          label: `${target.basename} › ${h.heading}`,
          hint: t('wiz.sourceHeading'),
          path: target.path,
          subpath: h.heading,
        });
      }
      for (const id of Object.keys(cache?.blocks ?? {})
        .filter((x) => !q || x.toLowerCase().includes(q))
        .slice(0, 2)) {
        out.push({
          kind: 'block',
          label: `${target.basename} › ${id}`,
          hint: t('wiz.sourceBlock'),
          path: target.path,
          subpath: '^' + id,
        });
      }
    }
    const files = this.sourceFileList()
      .filter((f) => !q || f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q));
    for (const f of files) {
      if (out.length >= 6) break;
      if (out.some((o) => o.path === f.path && !o.subpath)) continue;
      const pdf = f.extension === 'pdf';
      out.push({
        kind: pdf ? 'pdf' : 'file',
        label: f.basename + (pdf ? '.pdf' : ''),
        hint: pdf ? t('wiz.sourcePdf') : t('wiz.sourceFile'),
        path: f.path,
      });
    }
    return out.slice(0, 6);
  }

  /** 这张卡的原文笔记路径（标题/块候选的上下文），没有就交给调用方退回活动文件。 */
  private sourceContextPath(d: WizardDraft): string {
    const note = (d.sourceNote?.path ?? '').trim();
    if (note) return note;
    const parsed = openLinkOf(d.backlink ?? '');
    return parsed && /\.md$/i.test(parsed.path) ? parsed.path : '';
  }

  private sourceIconName(kind: SourceOption['kind']): string {
    if (kind === 'heading') return 'heading';
    if (kind === 'block') return 'hash';
    if (kind === 'pdf') return 'file-text';
    if (kind === 'url') return 'link';
    return 'file-text';
  }

  private renderSourceField(d: WizardDraft): HTMLElement {
    const field = createDiv({ cls: 'bzrv-wiz-field bzrv-wiz-srcfield' });
    field.dataset.key = d.key;
    field.createSpan({ cls: 'bzrv-wiz-label', text: t('wiz.source') });
    const view = originOfCard(d);
    if (view && !this.sourceEdit.has(d.key)) {
      const row = field.createDiv({ cls: 'bzrv-wiz-srcrow' });
      const chip = row.createSpan({ cls: 'bzrv-wiz-srcchip' });
      chip.appendChild(this.sourceIcon('file-text'));
      chip.createSpan({ cls: 'bzrv-wiz-srcname', text: view.label });
      const open = row.createEl('button', { cls: 'bzrv-wiz-srclink', text: t('wiz.sourceOpen') });
      open.type = 'button';
      open.addEventListener('click', () => {
        /* 编辑窗是带遮罩的弹窗：原地开原文只会开在遮罩背后，用户什么都看不到。
           先收起弹窗再跳；有已填内容就照常走二次确认，别把草稿悄悄丢了。 */
        const go = (): void => {
          this.close();
          /* 与 openCardSource 同一拍：等遮罩卸载、焦点回到主区域后再开文件 */
          window.setTimeout(() => { void openCardOrigin(this.app, d); }, 80);
        };
        if (this.hasUnsaved()) confirmDiscard(go);
        else go();
      });
      const change = row.createEl('button', { cls: 'bzrv-wiz-srcact', text: t('wiz.sourceChange') });
      change.type = 'button';
      change.addEventListener('click', () => {
        this.sourceEdit.add(d.key);
        this.render();
        window.requestAnimationFrame(() => {
          this.root.querySelector<HTMLInputElement>('.bzrv-wiz-srcinput')?.focus();
        });
      });
      const clear = row.createEl('button', { cls: 'bzrv-wiz-srcact', text: t('wiz.sourceClear') });
      clear.type = 'button';
      clear.addEventListener('click', () => {
        d.backlink = undefined;
        d.sourceLabel = undefined;
        d.sourceNote = undefined;
        this.sourceEdit.delete(d.key);
        this.render();
      });
      mountIcons(chip);
      /* PDF 只选到文件时给一个页码位：候选里挑不了页，又不想逼用户手写 URI */
      const parsed = openLinkOf(view.href);
      const pdfPath = parsed && /\.pdf$/i.test(parsed.path) ? parsed.path : '';
      if (pdfPath) {
        const pageRow = field.createDiv({ cls: 'bzrv-wiz-srcpage' });
        pageRow.createSpan({ cls: 'bzrv-wiz-srcpage-label', text: t('wiz.sourcePage') });
        const pageInput = pageRow.createEl('input', { cls: 'bzrv-wiz-srcpage-input' });
        pageInput.type = 'number';
        pageInput.min = '1';
        pageInput.value = String(pdfPageOf(d.backlink ?? '') ?? '');
        pageInput.placeholder = '—';
        pageInput.addEventListener('change', () => {
          const n = Math.trunc(Number(pageInput.value));
          const base = `obsidian://open?path=${encodeURIComponent(pdfPath)}`;
          d.backlink = Number.isFinite(n) && n > 0 ? `${base}#page=${n}` : base;
          d.sourceLabel = labelOfUri(d.backlink);
          this.render();
        });
      }
      return field;
    }

    const input = field.createEl('input', { cls: 'bzrv-wiz-input bzrv-wiz-srcinput' });
    input.type = 'text';
    input.value = '';
    input.placeholder = t('wiz.sourcePh');
    input.addEventListener('focus', () => this.openSourcePop(input, d));
    input.addEventListener('input', () => {
      this.sourceActive = 0;
      this.openSourcePop(input, d);
    });
    input.addEventListener('keydown', (e) => {
      const opts = this.sourceOptions(input.value, this.sourceContextPath(d));
      if (e.key === 'Escape') {
        this.closeSourcePop();
        return;
      }
      if (!opts.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        this.sourceActive = (this.sourceActive + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length;
        this.paintSourcePop(input, d);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.pickSource(d, opts[this.sourceActive] ?? opts[0]);
      }
    });
    if (this.sourceEdit.has(d.key)) {
      window.requestAnimationFrame(() => input.focus());
    }
    return field;
  }

  private paintSourcePop(input: HTMLInputElement, d: WizardDraft): void {
    const pop = this.sourcePop;
    if (!pop) return;
    pop.empty();
    const opts = this.sourceOptions(input.value, this.sourceContextPath(d));
    if (!opts.length) {
      pop.createDiv({ cls: 'bzrv-popover-empty', text: t('wiz.sourceEmpty') });
      this.positionSourcePop(input);
      return;
    }
    if (this.sourceActive >= opts.length) this.sourceActive = 0;
    opts.forEach((o, i) => {
      const item = pop.createDiv({ cls: 'bzrv-popover-item' });
      if (i === this.sourceActive) item.addClass('is-active');
      item.appendChild(this.sourceIcon(this.sourceIconName(o.kind)));
      item.createSpan({ cls: 'bzrv-wiz-srcopt-label', text: o.label });
      item.createSpan({ cls: 'bzrv-suggest-hint', text: o.hint });
      item.addEventListener('mouseenter', () => {
        this.sourceActive = i;
        pop.querySelectorAll('.bzrv-popover-item').forEach((el, k) => el.toggleClass('is-active', k === i));
      });
      item.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        this.pickSource(d, o);
      });
    });
    mountIcons(pop);
    this.positionSourcePop(input);
  }

  private positionSourcePop(input: HTMLInputElement): void {
    const pop = this.sourcePop;
    if (!pop) return;
    /* 输入框被重画/弹窗已关时直接收浮层，别把固定定位留在屏幕上 */
    if (!input.isConnected) { this.closeSourcePop(); return; }
    const rect = input.getBoundingClientRect();
    const width = Math.max(260, Math.min(rect.width, 360));
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    const height = pop.offsetHeight || 0;
    const below = window.innerHeight - rect.bottom;
    if (below < height + 12 && rect.top > height + 12) {
      pop.style.top = `${rect.top - height - 6}px`;
      pop.addClass('is-flip-up');
    } else {
      pop.style.top = `${rect.bottom + 6}px`;
      pop.removeClass('is-flip-up');
    }
  }

  private openSourcePop(input: HTMLInputElement, d: WizardDraft): void {
    if (this.sourcePop && this.sourcePopFor === input) {
      this.paintSourcePop(input, d);
      return;
    }
    this.closeSourcePop();
    const pop = document.body.createDiv({ cls: 'bzrv-popover bzrv-wiz-srcpop' });
    pop.setAttr('data-bzrv', '');
    /* 浮层挂在 body 上，必须压过弹窗遮罩（topifyZ 会发到 100000+），
       否则列表算得出坐标也被盖在遮罩下面。 */
    pop.style.zIndex = this.overlayZ();
    this.sourcePop = pop;
    this.sourcePopFor = input;
    const onDown = (ev: PointerEvent): void => {
      const t = ev.target as Node | null;
      if (t && (pop.contains(t) || input.contains(t))) return;
      this.closeSourcePop();
    };
    /* 浮层是 fixed：滚动弹窗正文或窗口尺寸变了，输入框会走、浮层不走，必须跟。
       scroll 不冒泡，用捕获接住内部滚动容器。 */
    const onMove = (): void => this.positionSourcePop(input);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    this.sourcePopOff = () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
    this.paintSourcePop(input, d);
  }

  private closeSourcePop(): void {
    this.sourcePopOff?.();
    this.sourcePopOff = null;
    this.sourcePop?.remove();
    this.sourcePop = null;
    this.sourcePopFor = null;
  }

  /** 弹窗当前层级 + 1：从面板根往上找第一个带 z-index 的祖先（遮罩那层）。 */
  private overlayZ(): string {
    let el: HTMLElement | null = this.root;
    while (el) {
      const z = Number(getComputedStyle(el).zIndex);
      if (Number.isFinite(z) && z > 0) return String(z + 1);
      el = el.parentElement;
    }
    return '1000';
  }

  private pickSource(d: WizardDraft, o: SourceOption): void {
    if (o.url) {
      d.backlink = o.url;
      d.sourceLabel = o.label;
    } else if (o.path) {
      /* subpath 按 URI 规则编码：中文标题/含空格的标题直接拼进 # 会让整条链接不合规；
         openLinkOf 负责在交给 openLinkText 前解回原文（见 card-origin.rawHashOf）。 */
      const sub = o.subpath ? `#${encodeURIComponent(o.subpath)}` : '';
      d.backlink = `obsidian://open?path=${encodeURIComponent(o.path)}${sub}`;
      d.sourceLabel = o.label;
    }
    /* 换了来源，旧笔记的字符范围不再成立 */
    d.sourceNote = undefined;
    this.sourceEdit.delete(d.key);
    this.closeSourcePop();
    this.render();
  }

  private renderQuestion(d: WizardDraft, qi: number, q: QuizQuestion): HTMLElement {
    const row = createDiv({ cls: 'bzrv-wiz-q' });
    const head = row.createDiv({ cls: 'bzrv-wiz-q-head' });
    head.createSpan({ cls: 'bzrv-wiz-q-no', text: String(qi + 1) });
    const del = head.createEl('button', { cls: 'bzrv-wiz-q-del' });
    del.type = 'button';
    del.appendChild(srOnly(t('wiz.deleteQuestion')));
    del.createSpan({ text: '✕' });
    del.disabled = this.busy;
    del.addEventListener('click', () => {
      d.questions.splice(qi, 1);
      this.render();
    });

    const input = row.createEl('input', { cls: 'bzrv-wiz-input' });
    input.type = 'text';
    input.value = q.question;
    /* 2026-12-12（清单 1212 第 2 条）：AI 做题卡的题干、选项与正确答案都允许改——
       生成只是草稿，用户才是最后拍板的人，不再只读。 */
    input.addEventListener('input', () => { q.question = input.value; });

    const opts = row.createDiv({ cls: 'bzrv-wiz-opts' });
    q.options.forEach((o, oi) => {
      const line = opts.createDiv({ cls: 'bzrv-wiz-opt' });
      if (q.correctIndices.includes(oi)) line.addClass('is-correct');
      const key = line.createEl('button', { cls: 'bzrv-wiz-opt-k' });
      key.type = 'button';
      key.setAttribute('aria-pressed', q.correctIndices.includes(oi) ? 'true' : 'false');
      key.title = t('wiz.toggleCorrect');
      /* 2026-12-12：多选正确项改成方形复选框（作者选定方案 A）——方框表达“可多选”，
         字母只是选项身份，不再靠浅色底和行尾小勾猜状态。 */
      key.createSpan({ cls: 'bzrv-wiz-opt-box' });
      key.createSpan({ cls: 'bzrv-wiz-opt-letter', text: String.fromCharCode(65 + oi) });
      const paint = (): void => {
        const on = q.correctIndices.includes(oi);
        line.toggleClass('is-correct', on);
        key.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (on) {
          if (!line.querySelector('.bzrv-wiz-opt-mark')) line.createSpan({ cls: 'bzrv-wiz-opt-mark', text: '✓' });
        } else {
          line.querySelector('.bzrv-wiz-opt-mark')?.remove();
        }
      };
      key.addEventListener('click', () => {
        const on = q.correctIndices.includes(oi);
        /* 至少留一个正确项：再点掉最后一个不让它生效，避免进来就交白卷 */
        if (on && q.correctIndices.length === 1) {
          notice(t('wiz.keepOneCorrect'), 'warning');
          return;
        }
        q.correctIndices = on
          ? q.correctIndices.filter((x) => x !== oi)
          : [...q.correctIndices, oi].sort((a, b) => a - b);
        paint();
      });
      const opt = line.createEl('input', { cls: 'bzrv-wiz-opt-t bzrv-wiz-opt-in' });
      opt.type = 'text';
      opt.value = o;
      opt.placeholder = t('wiz.optionPh', { k: String.fromCharCode(65 + oi) });
      opt.addEventListener('input', () => { q.options[oi] = opt.value; });
      const del = line.createEl('button', { cls: 'bzrv-wiz-opt-del' });
      del.type = 'button';
      del.disabled = q.options.length <= QUIZ_OPTIONS_MIN || this.busy;
      del.appendChild(srOnly(t('wiz.removeOption')));
      del.createSpan({ text: '✕' });
      del.addEventListener('click', () => this.removeOption(q, oi));
      paint();
    });
    if (q.options.length < QUIZ_OPTIONS_MAX) {
      const add = opts.createEl('button', { cls: 'bzrv-wiz-mini', text: t('wiz.addOption') });
      add.type = 'button';
      add.disabled = this.busy;
      add.addEventListener('click', () => this.addOption(q));
    }
    return row;
  }

  /** 删掉一个选项：正确项索引跟着收口（移除被删项、后面的前移；全空则保留第一项） */
  private removeOption(q: QuizQuestion, oi: number): void {
    if (q.options.length <= QUIZ_OPTIONS_MIN) {
      notice(t('wiz.keepTwoOptions'), 'warning');
      return;
    }
    q.options.splice(oi, 1);
    q.correctIndices = q.correctIndices
      .filter((x) => x !== oi)
      .map((x) => (x > oi ? x - 1 : x));
    if (!q.correctIndices.length) q.correctIndices = [0];
    this.render();
  }

  /** 加一个空选项（上限 4） */
  private addOption(q: QuizQuestion): void {
    if (q.options.length >= QUIZ_OPTIONS_MAX) return;
    q.options.push('');
    this.render();
  }

  private renderTools(body: HTMLElement, i: number): void {
    /* 编辑页不出这些工具：换题面 / 补 AI 内容走返回方式页，别在这里混着 */
    if (this.opts.edit) return;
    const d = this.drafts[i];
    if (!d) return;
    if (d.mode === 'plain') return;
    const bar = body.createDiv({ cls: 'bzrv-wiz-tools' });

    /* 2026-12-12（清单 1212 第 1 条）：确认题面的「AI 生成 / 重新生成」。
       手动制卡时是补内容，已用过模型时是换一版；两种情况都走同一个重生成。
       点下即进 loading：转圈 + 短标签「生成中…」、disabled 不能重复点；成功 / 失败都恢复。 */
    const genLoading = this.regenIndex === i;
    const gen = bar.createEl('button', {
      cls: 'bzrv-wiz-mini is-ai' + (genLoading ? ' is-loading' : ''),
    });
    gen.type = 'button';
    gen.disabled = this.busy || genLoading;
    if (genLoading) {
      gen.createDiv({ cls: 'bzrv-wiz-spinner' });
      gen.createSpan({ cls: 'bzrv-wiz-mini-label', text: t('wiz.regenerating') });
    } else {
      gen.textContent = d.generatedByAi === true ? t('wiz.aiRegen') : t('wiz.aiGen');
    }
    gen.addEventListener('click', () => void this.regen(i));

    if (d.mode === 'quiz') {
      if (d.generatedByAi === true) {
        const add = bar.createEl('button', { cls: 'bzrv-wiz-mini', text: t('wiz.addQuestion') });
        add.type = 'button';
        add.disabled = this.busy;
        add.addEventListener('click', () => void this.fillOne(i));
      } else {
        /* 手动制卡：不调模型，先插一道空题让用户自己填 */
        const add = bar.createEl('button', { cls: 'bzrv-wiz-mini', text: t('wiz.addQuestionManual') });
        add.type = 'button';
        add.disabled = this.busy;
        add.addEventListener('click', () => {
          d.questions.push({ question: '', options: ['', '', '', ''], correctIndices: [0], explain: '' });
          this.pendingScrollKey = d.key;
          this.render();
        });
      }
    }
  }

  /**
   * 按这一张草稿重新生成内容（2026-12-12）。
   *
   * 走和首次制卡同一条 generateCardContent，成功就整体替换题面：
   * 抽认卡换问句、做题卡换题库、挖空重挖；失败只提示，不动现有内容。
   */
  private async regen(i: number): Promise<void> {
    const d = this.drafts[i];
    if (!d || this.busy) return;
    if (!(await aiReadyOrGuide(t('ui.regenNeedsAi'), { beforeOpen: () => this.close() }))) return;
    this.busy = true;
    this.fillIndex = i;
    this.regenIndex = i;
    this.render();
    let generated: CardContentDraft | null = null;
    try {
      generated = await generateCardContent(this.cardOf(d), this.prepareCtx(d.mode, this.cardOf(d)));
    } catch {
      generated = null;
    }
    this.busy = false;
    this.fillIndex = -1;
    this.regenIndex = -1;
    if (this.cancelled) return;
    if (!generated) {
      this.render();
      notice(t('wiz.retryLater'), 'warning');
      return;
    }
    d.generatedByAi = true;
    d.aiFailed = false;
    if (d.mode === 'flashcard') {
      d.front = String(generated.qa?.q ?? '').trim() || d.front;
    } else if (d.mode === 'quiz') {
      d.questions = generated.questions ?? [];
      d.title = clipTitle(d.questions[0]?.question ?? d.title);
    } else if (d.mode === 'cloze') {
      const cloze = generated.cloze;
      d.cloze = cloze && cloze.blanks.length
        ? { text: cloze.text, blanks: [...cloze.blanks] }
        : { text: d.text, blanks: [] };
      /* 挖空编辑器按 key 缓存了旧区间，内容换了必须清掉重来 */
      this.clozeStates.delete(d.key);
    }
    this.pendingScrollKey = d.key;
    this.render();
    notice(t('wiz.regenDone'), 'success');
  }

  /* ── 挖空编辑器（鼠标拖选） ───────────────────────────── */

  private clozeState(d: WizardDraft): ClozeEditState {
    let st = this.clozeStates.get(d.key);
    if (!st) {
      const model = d.cloze ? clozeToRanges(d.cloze.text, d.cloze.blanks) : { plain: d.text, spans: [] };
      st = {
        plain: model.plain,
        spans: model.spans,
        preview: false,
        history: [],
        msg: '',
        granularity: 'word',
      };
      this.clozeStates.set(d.key, st);
    }
    return st;
  }

  private renderCloze(d: WizardDraft): HTMLElement {
    const st = this.clozeState(d);
    const box = createDiv({ cls: 'bzrv-wiz-cloze' });

    /* 按来源更新：旧空位默认不还原，用户点了这颗按钮才套映射算法 */
    const basis = this.opts.update?.restore;
    if (basis && basis.spans.length) {
      const row = box.createDiv({ cls: 'bzrv-wiz-restore-row' });
      const btn = row.createEl('button', {
        cls: 'bzrv-wiz-restore',
        text: t('upd.restore', { n: basis.spans.length }),
      });
      btn.type = 'button';
      btn.disabled = this.busy;
      btn.addEventListener('click', () => this.applyRestore(st));
      row.createSpan({ cls: 'bzrv-wiz-restore-hint', text: t('upd.restoreHint') });
    }

    const bar = box.createDiv({ cls: 'bzrv-wiz-cloze-bar' });
    bar.createSpan({ cls: 'bzrv-wiz-count', text: t('wiz.clozeCount', { n: st.spans.length }) });
    bar.createSpan({ cls: 'bzrv-wiz-grow' });
    const mini = (label: string, fn: () => void): void => {
      const b = bar.createEl('button', { cls: 'bzrv-wiz-mini', text: label });
      b.type = 'button';
      b.addEventListener('click', fn);
    };
    mini(t('wiz.undo'), () => this.clozeUndo(d));
    mini(t('wiz.clear'), () => {
      if (!st.spans.length) return;
      st.history.push(JSON.stringify(st.spans));
      st.spans = [];
      this.render();
    });
    mini(st.preview ? t('wiz.backToEdit') : t('wiz.preview'), () => {
      st.preview = !st.preview;
      this.render();
    });

    const touch = this.touchUI();
    const src = box.createDiv({
      cls: 'bzrv-wiz-cloze-src'
        + (st.preview ? ' is-preview' : '')
        + (touch ? ' is-touch' : ''),
    });
    src.dataset.key = d.key;
    /* 触屏没有鼠标：正文按词切成可点的单位，点一下挖、再点一下还原；
       桌面端仍用鼠标拖选（更精确）。 */
    if (touch) {
      /* 正文只读；挖 / 还原都在下方大号词块上做 */
      this.paintCloze(d, st, src);
      this.paintWordPicker(d, st, box);
    } else {
      this.paintCloze(d, st, src);
      if (!st.preview) {
        const onUp = (ev: Event): void => this.onClozeUp(ev, d, src);
        src.addEventListener('mouseup', onUp);
        src.addEventListener('touchend', onUp);
      }
    }

    /* 触屏的词块条自己带说明，再写一行提示会把词块挤出去 */
    if (!touch || st.preview) {
      box.createEl('p', {
        cls: 'bzrv-wiz-hint',
        text: st.preview
          ? t('wiz.previewHint')
          : t('wiz.clozeHint'),
      });
    }
    if (st.msg) box.createDiv({ cls: 'bzrv-wiz-note', text: st.msg });
    return box;
  }

  /** 「保留原挖空」：把旧卡的空位尽量搬到新题面上，搬完仍可手改 */
  private applyRestore(st: ClozeEditState): void {
    const basis = this.opts.update?.restore;
    if (!basis) return;
    const res = restoreClozeSpans({
      oldPlain: basis.plain,
      oldSpans: basis.spans,
      newPlain: st.plain,
    });
    if (!res.spans.length) {
      st.msg = t('upd.restoreNone', { n: res.total });
      /* 一处都没搬过来：面板里留一行说明，同时弹一次提示，不让用户以为按钮没反应 */
      notice(st.msg, 'warning');
      this.render();
      return;
    }
    st.history.push(JSON.stringify(st.spans));
    st.spans = res.spans;
    st.msg = res.uncertain
      ? t('upd.restoredSome', { kept: res.kept, total: res.total, guess: res.uncertain })
      : t('upd.restored', { kept: res.kept, total: res.total });
    this.render();
  }

  /** 把纯文本 + 区间画成段落与紫色空位 */
  private paintCloze(d: WizardDraft, st: ClozeEditState, src: HTMLElement): void {
    const paras = st.plain.split('\n');
    let base = 0;
    paras.forEach((text, pi) => {
      const p = src.createEl('p', { cls: 'bzrv-wiz-para' });
      p.dataset.i = String(pi);
      const segs = st.spans
        .filter((s) => s.start < base + text.length && s.end > base)
        .map((s) => ({
          gs: Math.max(s.start, base),
          ge: Math.min(s.end, base + text.length),
          s: Math.max(s.start, base) - base,
          e: Math.min(s.end, base + text.length) - base,
        }))
        .sort((a, b) => a.s - b.s);

      let cur = 0;
      for (const seg of segs) {
        if (seg.s > cur) p.appendChild(document.createTextNode(text.slice(cur, seg.s)));
        /* 触屏下正文里的空位只展示、不可点：取消操作只在下方词块上做，
           免得手指点偏把已经挖好的空位误还原。 */
        p.appendChild(this.makeBlank(st, text.slice(seg.s, seg.e), seg.gs, seg.ge, !this.touchUI()));
        cur = seg.e;
      }
      if (cur < text.length) p.appendChild(document.createTextNode(text.slice(cur)));
      base += text.length + 1;
    });
  }

  /** 触屏（手机 / 平板 / Obsidian 移动端模拟）走点词编辑，不走拖选 */
  private touchUI(): boolean {
    if (Platform.isMobile) return true;
    try {
      return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    } catch {
      return false;
    }
  }

  /** 一个空位的 DOM（编辑态显示半透明原文，预览态只留下划线） */
  private makeBlank(
    st: ClozeEditState,
    label: string,
    gs: number,
    ge: number,
    interactive = !st.preview,
  ): HTMLElement {
    const no = st.spans.findIndex((s) => s.start === gs && s.end === ge) + 1;
    const mark = createSpan({ cls: 'bzrv-wiz-blank' });
    mark.createSpan({ cls: 'bzrv-wiz-blank-text', text: label });
    mark.createSpan({ cls: 'bzrv-wiz-blank-no', text: String(no) });
    mark.dataset.start = String(gs);
    mark.dataset.end = String(ge);
    if (interactive && !st.preview) {
      mark.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (window.getSelection()?.toString()) return;
        st.history.push(JSON.stringify(st.spans));
        st.spans = removeSpan(st.spans, gs, ge);
        st.msg = t('wiz.restored');
        this.render();
      });
    }
    return mark;
  }

  /**
   * 触屏版：正文只读，下方给一排大号词块。
   *
   * 不把正文里的字当点击目标——字小、密集，手指必然点偏，还会把已经挖好的
   * 空位误还原。词块是独立按钮（约 34px 高、6px 间距），点一下挖、再点一下
   * 只取消这一个词；可切换到「按字」处理分词不合适的句子。
   */
  private paintWordPicker(d: WizardDraft, st: ClozeEditState, box: HTMLElement): void {
    const wrap = box.createDiv({ cls: 'bzrv-wiz-picker' });
    const bar = wrap.createDiv({ cls: 'bzrv-wiz-picker-bar' });
    bar.createSpan({ cls: 'bzrv-wiz-picker-label', text: t('wiz.tapWord') });
    const grain = bar.createEl('button', {
      cls: 'bzrv-wiz-mini',
      text: st.granularity === 'char' ? t('wiz.byWord') : t('wiz.byChar'),
    });
    grain.type = 'button';
    grain.addEventListener('click', () => {
      st.granularity = st.granularity === 'word' ? 'char' : 'word';
      this.render();
    });

    const list = wrap.createDiv({ cls: 'bzrv-wiz-picker-list' });
    list.dataset.key = d.key;
    const paras = st.plain.split('\n');
    let base = 0;
    for (const text of paras) {
      for (const token of this.segment(text, st.granularity)) {
        if (!token.word) continue;
        const start = base + token.index;
        const end = start + token.text.length;
        const on = st.spans.some((s) => s.start < end && s.end > start);
        const chip = list.createEl('button', {
          cls: 'bzrv-wiz-chip' + (on ? ' is-on' : ''),
          text: token.text,
        });
        chip.type = 'button';
        if (on) chip.appendChild(createSpan({ cls: 'bzrv-sr-only', text: t('wiz.clozeDone') }));
        chip.addEventListener('click', () => this.toggleChip(d, st, start, end));
      }
      base += text.length + 1;
    }
  }

  /** 分词：优先 Intl.Segmenter，失败退回「空白 / 单字」；char 模式逐字 */
  private segment(
    chunk: string,
    granularity: 'word' | 'char' = 'word',
  ): Array<{ text: string; index: number; word: boolean }> {
    const isWord = (s: string): boolean => /[^\s]/.test(s) && !/^[\p{P}\p{S}]+$/u.test(s);
    if (granularity === 'char') {
      const out: Array<{ text: string; index: number; word: boolean }> = [];
      let index = 0;
      for (const ch of Array.from(chunk)) {
        out.push({ text: ch, index, word: isWord(ch) });
        index += ch.length;
      }
      return out;
    }
    try {
      const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment(t: string): Iterable<{ segment: string; index: number }> } }).Segmenter;
      if (Seg) {
        const seg = new Seg('zh-CN', { granularity: 'word' });
        const out: Array<{ text: string; index: number; word: boolean }> = [];
        for (const part of seg.segment(chunk)) {
          out.push({ text: part.segment, index: part.index, word: isWord(part.segment) });
        }
        return out;
      }
    } catch {
      /* 老 WebView 没分词器：走下面的兜底 */
    }
    const out: Array<{ text: string; index: number; word: boolean }> = [];
    for (const m of chunk.matchAll(/\s+|[^\s]/gu)) {
      const text = m[0] ?? '';
      if (!text) continue;
      out.push({ text, index: m.index ?? 0, word: isWord(text) });
    }
    return out;
  }

  /** 点词：没挖过就挖；已挖空只取消这一个词，不动相邻的空 */
  private toggleChip(d: WizardDraft, st: ClozeEditState, start: number, end: number): void {
    void d;
    const hit = st.spans.some((s) => s.start < end && s.end > start);
    if (hit) {
      st.history.push(JSON.stringify(st.spans));
      st.spans = removeRangeFromSpans(st.spans, start, end);
      st.msg = '';
      this.render();
      return;
    }
    const res = addSpan(st.plain, st.spans, start, end, { maxSpan: this.maxSpan() });
    if (res.action === 'rejected') {
      st.msg = res.reason === 'tooLong'
        ? t('wiz.tooLong')
        : res.reason === 'visible'
          ? t('wiz.keepHint')
          : t('wiz.noText');
      this.render();
      return;
    }
    st.history.push(JSON.stringify(st.spans));
    st.spans = res.spans;
    st.msg = '';
    this.render();
  }

  private onClozeUp(ev: Event, d: WizardDraft, src: HTMLElement): void {
    void ev;
    if (this.busy) return;
    const st = this.clozeState(d);
    if (st.preview) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    if (!src.contains(range.commonAncestorContainer)) return;

    const start = this.clozeOffset(src, range.startContainer, range.startOffset);
    const end = this.clozeOffset(src, range.endContainer, range.endOffset);
    sel.removeAllRanges();
    if (start == null || end == null) return;

    const res = addSpan(st.plain, st.spans, start, end, { maxSpan: this.maxSpan() });
    if (res.action === 'rejected') {
      st.msg = res.reason === 'tooLong'
        ? t('wiz.tooLong')
        : res.reason === 'visible'
          ? t('wiz.keepHint')
          : t('wiz.noText');
      this.render();
      return;
    }
    st.history.push(JSON.stringify(st.spans));
    st.spans = res.spans;
    st.msg = res.action === 'removed' ? t('wiz.restoredN', { n: res.count ?? 1 }) : '';
    this.render();
  }

  /** DOM 选区 → 纯文本下标（段落起点由段落文本长度累加，空位编号不计） */
  private clozeOffset(src: HTMLElement, node: Node, offset: number): number | null {
    const box = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
    const p = box?.closest?.('.bzrv-wiz-para') as HTMLElement | null;
    if (!p) return null;
    const paras = Array.from(src.querySelectorAll<HTMLElement>('.bzrv-wiz-para'));
    const idx = paras.indexOf(p);
    if (idx < 0) return null;
    let start = 0;
    for (let i = 0; i < idx; i += 1) start += paraTextLength(paras[i]) + 1;
    const prefix = textOffsetIn(p, node, offset);
    if (prefix == null) return null;
    return start + prefix;
  }

  private clozeUndo(d: WizardDraft): void {
    const st = this.clozeState(d);
    const prev = st.history.pop();
    if (!prev) return;
    st.spans = JSON.parse(prev) as ClozeSpan[];
    st.msg = t('wiz.undone');
    this.render();
  }

  /* ── 出题 ─────────────────────────────────────────────── */

  private async beginGeneration(): Promise<void> {
    if (this.busy) return;
    /* 用户在方式屏自己选了：这句「已按设置」就不该再出现 */
    this.presetMode = null;
    /* 勾了「以后都用这个方式」：写进 Review 自己的「新卡默认方式」 */
    if (this.remember) {
      const settings = getSettings();
      settings.reviewCardDefaultMethod = this.mode;
      await saveSettings().catch(() => undefined);
    }
    if (this.opts.edit) {
      /* 编辑：同一方式且卡上真有题面，就直接沿用；卡上原本是空壳
         （老题库丢了 / 抽认卡没问句）才补生成一次，避免停在存不了的空页。 */
      if (this.mode === this.opts.edit.draft.mode && this.editDraftUsable()) {
        this.showEditDraft();
        return;
      }
      if (this.needsAi(this.mode) && !(await aiReadyOrGuide(t('wiz.needAi'), { beforeOpen: () => this.close() }))) return;
      await this.generateEdit();
      return;
    }
    if (!this.opts.target && this.needsAi(this.mode) && !(await aiReadyOrGuide(t('wiz.needAi'), { beforeOpen: () => this.close() }))) return;
    await this.generateAll();
  }

  /** 卡上现成题面能不能直接摆出来；空壳才允许同方式补生成 */
  private editDraftUsable(): boolean {
    const d = this.opts.edit?.draft;
    if (!d) return false;
    if (d.mode === 'plain') return true;
    /* 抽认卡问句可选：空着也算可用，不必为了「卡上有没有问句」再跑一次模型 */
    if (d.mode === 'flashcard') return true;
    if (d.mode === 'cloze') return !!d.cloze?.blanks?.length;
    return !!d.questions.length;
  }

  /** 同一方式：把卡上现成题面摆到确认页，不调 AI */
  private showEditDraft(): void {
    const edit = this.opts.edit;
    if (!edit) return;
    const src = this.sources[0];
    const d: WizardDraft = {
      ...edit.draft,
      key: src.key,
      bookTitle: src.bookTitle,
      text: src.text,
    };
    if (src.comment != null) d.comment = src.comment;
    this.drafts = [d];
    this.states = ['update'];
    this.generating = false;
    this.busy = false;
    this.step = 'edit';
    this.render();
  }

  /** 换方式：按新方式生成一版，确认后才写回 */
  private async generateEdit(): Promise<void> {
    const edit = this.opts.edit;
    if (!edit) return;
    const src = this.sources[0];
    this.busy = true;
    this.generating = true;
    this.genDone = 0;
    this.drafts = [];
    this.states = [];
    this.clozeStates.clear();
    this.step = 'edit';
    this.render();
    let content: CardContentDraft | null = null;
    try {
      content = await edit.generate(this.mode);
    } catch {
      content = null;
    }
    if (this.cancelled) return;
    this.busy = false;
    this.generating = false;
    if (!content) {
      this.drafts = edit ? [edit.draft] : [];
      this.step = 'pick';
      this.render();
      notice(t('wiz.editGenFailed'), 'warning');
      return;
    }
    this.drafts = [wizardDraftOf(src, this.mode, content)];
    this.states = ['update'];
    this.step = 'edit';
    this.render();
  }

  private async generateAll(): Promise<void> {
    this.busy = true;
    this.generating = true;
    this.genDone = 0;
    this.drafts = [];
    this.states = [];
    this.clozeStates.clear();
    this.step = 'edit';
    this.render();

    if (this.opts.target) {
      await this.generateTarget();
      return;
    }

    const out: WizardDraft[] = [];
    for (let i = 0; i < this.sources.length; i += 1) {
      const draft = await this.makeDraft(this.sources[i], this.mode);
      out.push(draft);
      this.genDone = i + 1;
      const bar = this.root.querySelector<HTMLElement>('.bzrv-wiz-genbar-text');
      if (bar) bar.textContent = this.progressText();
      if (this.cancelled) return;
    }
    if (this.cancelled) return;

    this.drafts = out;
    this.states = markWizardStates(out.map((d) => d.key), this.existing, this.quotaRemaining);
    this.generating = false;
    this.busy = false;
    this.render();
  }

  /** 改原卡：四选一之后只出一条草稿；旧题面能复用就直接切 */
  private async generateTarget(): Promise<void> {
    const target = this.opts.target!;
    const entry = await target.generate(this.mode);
    if (this.cancelled) return;
    if (!entry) {
      this.generating = false;
      this.busy = false;
      /* 按来源更新没有方式可选：生成失败就收窗，别把用户丢在一个点不动的四选一上 */
      if (this.opts.update) {
        this.close();
        notice(t('upd.failed'), 'warning');
        return;
      }
      this.step = 'pick';
      this.render();
      /* 先试再引导：换方式且旧题面还在时根本不该拦 AI 配置（2026-12-02 秒切换口径）。
         真的没生成出来，再按旧流程问一次 AI 配置。 */
      if (modeNeedsAI(this.mode) && !(await aiReadyOrGuide(
        this.opts.update ? t('upd.needsAi') : t('ui.regenNeedsAi'),
        { beforeOpen: () => this.close() },
      ))) return;
      notice(this.opts.update ? t('upd.failed') : t('ui.regenFailed'), 'warning');
      return;
    }
    if (entry.reused) {
      const ok = await target.apply(entry);
      this.generating = false;
      this.busy = false;
      if (!ok) {
        this.step = 'pick';
        this.render();
        notice(t('ui.regenFailed'), 'warning');
        return;
      }
      notice(t('ui.modeSwitched', { mode: modeLabelOf(this.mode) }), 'success');
      try {
        await target.applied?.();
      } catch {
        /* 刷新失败不影响已经写回的内容 */
      }
      this.close();
      return;
    }
    const src = this.sources[0];
    if (!src) {
      this.generating = false;
      this.busy = false;
      this.step = 'pick';
      this.render();
      return;
    }
    this.drafts = [wizardDraftOf(src, this.mode, entry.draft)];
    if (entry.fallback) this.drafts[0].aiFailed = true;
    this.states = ['update'];
    this.generating = false;
    this.busy = false;
    this.step = 'edit';
    this.render();
  }

  /**
   * 这一步要不要真的调 AI。
   *
   * 挖空卡打开「从干净内容开始挖」后，确认页直接给原文，不需要 AI；
   * 2026-12-12：AI 组关掉「制卡默认使用 AI」后，抽认卡 / 做题 / 挖空也一律先手写，
   * 确认页再按需点「AI 生成」；
   * 其余需要 AI 的方式照旧先检查配置。
   */
  private needsAi(mode: WizardMode): boolean {
    if (!modeNeedsAI(mode)) return false;
    if (getSettings().aiCardDefault === false) return false;
    if (mode === 'cloze' && getSettings().reviewClozeSkipAi === true) return false;
    return true;
  }

  /** 单个空位的字数上限：设置里打开「不限制挖空长度」就放开 */
  private maxSpan(): number {
    return getSettings().reviewClozeNoMaxSpan === true ? Number.POSITIVE_INFINITY : MAX_SPAN;
  }

  private prepareCtx(mode: WizardMode, card: ReviewCard): CardPrepareContext {
    return {
      mode,
      loadCard: async () => card,
      updateCard: async () => undefined,
      loadQuiz: async () => null,
      saveQuiz: async () => undefined,
      makeAI: safeMakeAI,
    };
  }

  private cardOf(d: WizardDraft): ReviewCard {
    const card: ReviewCard = {
      key: d.key,
      bookTitle: d.bookTitle,
      text: d.text,
      mode: d.mode,
    };
    if (d.chapterTitle) card.chapterTitle = d.chapterTitle;
    if (d.aiText) card.aiText = d.aiText;
    if (d.comment) card.comment = d.comment;
    if (d.backlink) card.backlink = d.backlink;
    if (d.sourceLabel) card.sourceLabel = d.sourceLabel;
    if (d.sourceNote) card.sourceNote = d.sourceNote;
    return card;
  }

  /** 一条来源 → 一张待确认的草稿（挖空与抽认卡失败时都有兜底） */
  private async makeDraft(src: CardWizardSource, mode: WizardMode): Promise<WizardDraft> {
    const d: WizardDraft = {
      key: src.key,
      bookTitle: src.bookTitle,
      text: src.text,
      mode,
      front: '',
      title: '',
      questions: [],
      cloze: null,
    };
    if (src.aiText) d.aiText = src.aiText;
    if (src.chapterTitle) d.chapterTitle = src.chapterTitle;
    if (src.comment) d.comment = src.comment;
    if (src.backlink) d.backlink = src.backlink;
    if (src.sourceLabel) d.sourceLabel = src.sourceLabel;
    if (src.sourceNote) d.sourceNote = src.sourceNote;
    if (mode === 'plain') return d;

    /* 「从干净内容开始挖」：确认页不调 AI，直接摆原文、零空位，让用户自己拖选。 */
    if (mode === 'cloze' && getSettings().reviewClozeSkipAi === true) {
      d.cloze = { text: src.text, blanks: [] };
      return d;
    }

    /* 2026-12-12：关掉「制卡默认使用 AI」→ 新建卡三种方式都先给空白题面，用户自己写；
       确认页的「AI 生成」按钮再按这张卡补内容。显式的「重新生成」入口（target）除外，
       那是用户主动点名要 AI。 */
    if (getSettings().aiCardDefault === false && !this.opts.target) {
      d.generatedByAi = false;
      if (mode === 'cloze') d.cloze = { text: src.text, blanks: [] };
      /* 抽认卡正面留空（提示语在输入框里），做题卡空题库等用户手动加题 */
      return d;
    }

    const card = this.cardOf(d);
    let generated: CardContentDraft | null = null;
    try {
      generated = await generateCardContent(card, this.prepareCtx(mode, card));
    } catch {
      generated = null;
    }
    if (this.cancelled) return d;

    /* 模型没回来：照旧兜底，但卡上要让用户知道「这版不是 AI 出的」，并给重试 */
    if (!generated) d.aiFailed = true;
    else d.generatedByAi = true;

    if (mode === 'flashcard') {
      /* 出不来就问原文本身：宁可退化成全文回忆，也不给一张空白卡。
         整篇笔记的原文可能几千字，问句面必须截短——不然复习时那面就是一大段正文。 */
      d.front = String(generated?.qa?.q ?? '').trim() || clipTitle(plainHeadOf(src.text), 60);
      return d;
    }
    if (mode === 'quiz') {
      d.questions = generated?.questions ?? [];
      d.title = clipTitle(d.questions[0]?.question ?? '');
      return d;
    }

    const cloze = generated?.cloze ?? ruleCloze(src.text);
    d.cloze = cloze.blanks.length
      ? { text: cloze.text, blanks: cloze.blanks }
      : { text: src.text, blanks: [] };
    return d;
  }

  private async fillOne(i: number): Promise<void> {
    const d = this.drafts[i];
    if (!d || this.busy) return;
    this.busy = true;
    this.fillIndex = i;
    this.render();
    const q = await generateOneQuizQuestion(this.cardOf(d), safeMakeAI);
    this.busy = false;
    this.fillIndex = -1;
    if (this.cancelled) return;
    if (!q) {
      this.render();
      notice(t('wiz.retryLater'), 'warning');
      return;
    }
    const flat = (s: string): string => s.replace(/\s+/g, '');
    if (d.questions.some((x) => flat(x.question) === flat(q.question))) {
      this.render();
      notice(t('wiz.duplicate'), 'info');
      return;
    }
    d.questions.push(q);
    this.pendingScrollKey = d.key;
    this.render();
  }

  /* ── 入库 ─────────────────────────────────────────────── */

  private validate(): string | null {
    for (const d of this.drafts) {
      /* 2026-12-13：抽认卡问句改为可选——留空时列表标题退回正文首句，
         不再要求「必须写一句才能入库」。 */
      if (d.mode !== 'cloze') {
        /* 2026-12-12：手动添加的空题不能带进库——题干、四个选项、正确项缺一不可。 */
        if (d.mode === 'quiz') {
          if (!d.questions.length) return this.opts.edit ? t('wiz.quizEmptyEdit') : t('wiz.quizEmpty');
          for (const q of d.questions) {
            const optionsOk = q.options.length >= QUIZ_OPTIONS_MIN && q.options.length <= QUIZ_OPTIONS_MAX
              && q.options.every((o) => String(o ?? '').trim());
            if (!String(q.question ?? '').trim() || !optionsOk || !q.correctIndices.length) {
              return t('wiz.quizIncomplete');
            }
          }
        }
        continue;
      }
      const st = this.clozeState(d);
      const cloze = rangesToCloze(st.plain, st.spans);
      if (!cloze.blanks.length) return t('wiz.clozeEmpty');
    }
    return null;
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    const bad = this.validate();
    if (bad) {
      notice(bad, 'warning');
      return;
    }
    if (this.opts.edit) {
      const d = this.drafts[0];
      if (!d) return;
      if (d.mode === 'cloze') {
        const st = this.clozeState(d);
        d.cloze = rangesToCloze(st.plain, st.spans);
      }
      this.busy = true;
      this.render();
      try {
        const ok = await this.opts.edit.apply(wizardDraftToContent(d), {
          backlink: d.backlink,
          sourceLabel: d.sourceLabel,
          sourceNote: d.sourceNote,
        });
        this.busy = false;
        if (!ok) {
          notice(t('wiz.editFailed'), 'warning');
          this.render();
          return;
        }
        notice(t('wiz.editDone'), 'success');
        try {
          await this.opts.edit.applied?.();
        } catch {
          /* 刷新失败不影响已经写回的内容 */
        }
        this.close();
      } catch {
        this.busy = false;
        this.render();
        notice(t('wiz.editFailed'), 'warning');
      }
      return;
    }
    if (this.opts.target) {
      const d = this.drafts[0];
      if (!d) return;
      if (d.mode === 'cloze') {
        const st = this.clozeState(d);
        d.cloze = rangesToCloze(st.plain, st.spans);
      }
      this.busy = true;
      this.render();
      try {
        const ok = await this.opts.target.apply({ reused: false, draft: wizardDraftToContent(d) });
        this.busy = false;
        if (!ok) {
          notice(this.opts.update ? t('upd.failed') : t('ui.regenFailed'), 'warning');
          this.render();
          return;
        }
        notice(this.opts.update ? t('upd.done') : t('ui.regenDone'), 'success');
        try {
          await this.opts.target.applied?.();
        } catch {
          /* 刷新失败不影响已经写回的内容 */
        }
        this.close();
      } catch {
        this.busy = false;
        this.render();
        notice(t('ui.regenFailed'), 'warning');
      }
      return;
    }
    const fresh = this.drafts.filter((_, i) => this.states[i] !== 'exists');
    if (!fresh.length) {
      notice(t('wiz.allInPlan'), 'info');
      this.close();
      return;
    }

    /* 提交前把编辑器里的区间写回草稿（挖空是这里唯一「边改边存」的方式） */
    for (const d of fresh) {
      if (d.mode !== 'cloze') continue;
      const st = this.clozeState(d);
      d.cloze = rangesToCloze(st.plain, st.spans);
    }

    this.busy = true;
    this.render();
    try {
      const res = await this.host.addCards(fresh.map(draftToInput));
      /* 所有入口共用同一句结果话术（2026-11-21 统一流程）：
         别再每个入口各写一套「已在复习中」「加了 0 条」的说法。 */
      notice(addSummaryText(res, t('wiz.sheet')), addHappened(res) ? 'success' : 'warning');
      try {
        this.opts.onAdded?.(res);
      } catch {
        /* 回调失败不回收已经进计划的卡 */
      }
      this.close();
    } catch {
      notice(t('wiz.addFailed'), 'error');
      this.busy = false;
      this.render();
    }
  }

  private close(): void {
    this.closeSourcePop();
    this.auditObserver?.disconnect();
    this.auditObserver = null;
    this.cancelled = true;
    this.closeModal?.();
  }

  /** 这一屏有没有「关了会丢」的内容：生成中、已生成草稿、或正在编辑原卡 */
  private hasUnsaved(): boolean {
    return this.generating || this.drafts.length > 0 || this.step === 'edit';
  }

  /** 统一的关闭闸：有内容先二次确认，没内容直接关 */
  private requestClose(): void {
    if (!this.hasUnsaved()) {
      this.close();
      return;
    }
    confirmDiscard(() => this.close());
  }
}
