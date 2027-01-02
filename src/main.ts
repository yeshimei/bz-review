/**
 * Review（复习）插件入口
 *
 * 与 bz 的关系：复习从 bz 独立成付费插件，**bz 里那份原样保留不动**。
 * 付费形态照 bz Reader / 归物本：一个完整插件包，激活码离线验签；
 * 基础版笔记与划线卡合计 50 条，高级版不限，功能两边完全一致。
 *
 * 数据：自己的 review.json（默认库根 bz-review/storage），与 bz 的 CONFIG/STORAGE
 * 分开存，两个插件同时装也不会互相覆盖。
 */
import { Plugin, TFile, TFolder } from 'obsidian';
import { DEFAULT_SETTINGS, applyAccent } from './settings';
import type BzSettings from './settings';
import { migrateAutoSettings } from './review/auto/auto-config';
import { setApp } from './core/app';
import { setPluginRelDir } from './core/plugin-path';
import { getSettings, saveSettings, setSettingsProvider, setSettingsSaver, setSettingsPanelOpener, setLicenseClearer } from './core/settings-provider';
import { setAISettingsProvider, resetAIProviderCache } from './core/ai';
import {
  ensureReview,
  unloadReview,
  openReviewPanel,
  openReviewReport,
  openReviewBooks,
  openReviewCardManager,
  openQuizPractice,
  reviewAddCurrent,
  reviewAddSelection,
  reviewAddPath,
  reviewRemoveCurrent,
  reviewJumpOverdue,
  reviewStart,
  reviewMarkDialog,
  reviewMarkRating,
  openCardWizardForAdd,
  uiManager,
} from './review';
import type { CardWizardOptions } from './review/card-wizard';
import { openAddToReviewFlow } from './review/add-flow';
import { bindStudyReviewTab } from './review/embedded-home';
import {
  activateLicense as activateLicenseOf,
  clearLicense as clearLicenseOf,
  refreshLicense,
  licenseFacts,
  setLicenseFailHistory,
  setLicenseFactsHook,
  licenseSummary as licenseSummaryOf,
  setLatestVersion,
  setPluginVersion,
  getLicenseState,
  currentLicenseCode,
  applyOnlineActivation,
  confirmLicenseActiveByServer,
  clearRevokedMark,
  noteRevoked,
  setMinVersionBlock,
  setOfflinePolicyBlock,
} from './data/entitlement';
import {
  refreshRevoked,
  setRevokedBackend,
  markRevoked,
  markRevokedChecked,
  revokedLastFailure,
} from './data/revoked';
import {
  activateOnline,
  backfillOnline,
  checkOnline,
  deactivateOnline,
  licenseApiMeta,
  type LicenseApiResult,
  type LicenseNotice,
  type LicensePolicy,
} from './data/license-api';
import {
  DEFAULT_LICENSE_API_BASE,
  LICENSE_CONFIG_TTL_MS,
  currentLicenseApiBase,
  refreshLicenseApiConfig,
  setLicenseApiBase,
  type RefreshConfigOpts,
} from './data/license-config';
import { setLicenseActions } from './data/license-actions';
import { openAnnouncementDialog } from './review/ui/announcement-dialog';
import type { BzrAnnouncement, BzrAnnouncementBlock } from './review/ui/bzr-data';
import { probeSources } from './data/remote-source';
import { refreshPatrons } from './review/ui/patrons';
import { refreshBzrData } from './review/ui/bzr-data';
import { ensureLatestVersion, hasUpdate, readUpdateState, shouldNotify, writeUpdateState } from './data/plugin-update';
import { readLicenseMirror, writeLicenseMirror, type CodeStorage } from './data/license-mirror';
import { clockSeenAt, noteSeen, seedClock } from './data/trusted-clock';
import { getReviewPlanApi } from './review/reader-api';
import type { ReviewAddSummary, ReviewCardInput, ReviewNoteStatus } from './review/reader-api';
import { ReviewPanelView } from './review/panel-view';
import { reviewApp } from './review/app';
import { deckOf } from './review/deck';
import { computeStats } from './review/stats';
import { forecastLoad, partitionQueue, DEFAULT_R_THRESHOLD } from './review/queue';
import { DEFAULT_W } from './review/fsrs';
import type { CardMode } from './review/card-ai';
import { defaultCardMethod } from './review/card-mode';
import { REVIEW_VIEW_TYPE } from './review/panel-mode';
import { importFromBzWithConfirm } from './data/migrate';
import { isBzPluginEnabled } from './core/plugin-path';
import { hostLanguageCode, initLocale, isLocale, locale, onLocaleChange, t } from './i18n';
import { compareVersions } from './core/version';
import { bindMobileViewport } from './core/viewport';
import { BzReviewSettingTab } from './settings-tab';
import { installScopeGuard, markOwned } from './core/scope';
import { setNoticeEmbedded, notice } from './core/notice';
import { devAutoOpen } from './core/dev-auto-open';

/** 取 localStorage；隐私模式 / 移动端 WebView 可能抛错，退回 null（镜像降级，主流程照旧） */
function localStorageOf(): CodeStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export default class ReviewPlugin extends Plugin {
  settings: BzSettings;

  /** 在线授权：周期上报定时器 / 定向公告防重入 / 卸载标记 */
  private licenseCheckTimer: number | null = null;
  private licenseNoticeBusy = false;
  private licenseClosed = false;

  /**
   * 给 bz Reader 用的门面（2026-11-16）。
   *
   * 分工是「Reader 决定哪些内容值得复习，Review 只负责复习」，所以 Reader 那边
   * 挑完章节、出完题，只需要往这里交卡片。放在插件实例上而不是全局变量：
   * Reader 用 `app.plugins.plugins['bz-review'].reviewApi` 探测，拿不到就按
   * 「这台库没装 Review」降级，不会抛错。
   *
   * 每个方法进来先 `ensureReview`：Reader 可能在用户从没打开过复习面板之前
   * 就点了「加入复习」，那时域还没初始化、门面是空的。
   */
  readonly reviewApi = {
    /** 契约版本：v2 quota()；v3 embedInto()；v4 setDefaultCardMethod() / focusCard()；
     *  v5 openCardFlow()——统一制卡流程搬进 Review，Reader 只交来源；
     *  v6 openReaderFlow()——从阅读器整条流程（选书 / 挑范围 / AI 挑）也归 Review，
     *  Reader 只留内容接口；
     *  v7 rateCard() / openPanel() / openQuizPractice()——工作台联动：评级、开面板、开做题练习；
     *  v8 startRound()——工作台按逾期 / 今天 / 牌组直接开始本轮；
     *  v9 全量门面：书库条目读取 / 牌组 / 统计 / 预测 / 撤销 / 命令 / 通用 invoke。 */
    version: 9,
    /** 列出本插件注册的全部命令（完整 id + 名称），新工作台组件可直接 command 调用 */
    commands: (): Array<{ id: string; name: string }> => {
      const reg = (this.app as unknown as {
        commands?: {
          commands?: Record<string, { id?: string; name?: string }>;
          listCommands?: () => Array<{ id: string; name: string }>;
        };
      }).commands;
      const list = reg?.commands && typeof reg.commands === 'object'
        ? Object.values(reg.commands).map((c) => ({ id: String(c?.id ?? ''), name: String(c?.name ?? '') }))
        : (reg?.listCommands?.() ?? []);
      return list
        .filter((c) => c.id.startsWith('bz-review:'))
        .map((c) => ({ id: c.id, name: c.name }));
    },
    /** 执行一条本插件命令；接受完整 id 或短 id；返回命令是否存在 */
    command: (id: string): boolean => {
      const raw = String(id ?? '').trim();
      if (!raw) return false;
      const full = raw.startsWith('bz-review:') ? raw : `bz-review:${raw}`;
      const reg = (this.app as unknown as {
        commands?: {
          commands?: Record<string, { id?: string }>;
          listCommands?: () => Array<{ id: string; name: string }>;
          executeCommandById?: (id: string) => unknown;
        };
      }).commands;
      const exists = reg?.commands && typeof reg.commands === 'object'
        ? Object.values(reg.commands).some((c) => String(c?.id ?? '') === full)
        : (reg?.listCommands?.() ?? []).some((c) => c.id === full);
      if (!exists) return false;
      reg?.executeCommandById?.(full);
      return true;
    },
    /** 读取全部复习条目（笔记 + 划线卡），原样返回数据层结构 */
    items: async () => {
      ensureReview(this.app);
      const dm = reviewApp.dataManager;
      if (!dm) {
        reviewApp.ensure(this.app);
        return (await reviewApp.dataManager?.loadItems()) ?? [];
      }
      return dm.loadItems();
    },
    /** 牌组清单及条目数（与面板 deckOf 口径一致） */
    decks: async () => {
      ensureReview(this.app);
      reviewApp.ensure(this.app);
      const items = (await reviewApp.dataManager?.loadItems()) ?? [];
      const map = new Map<string, { name: string; total: number; cards: number; notes: number }>();
      for (const item of items) {
        const name = deckOf(item) || t('deck.ungrouped');
        const entry = map.get(name) ?? { name, total: 0, cards: 0, notes: 0 };
        entry.total += 1;
        if (item.kind === 'card' || item.card) entry.cards += 1;
        else entry.notes += 1;
        map.set(name, entry);
      }
      return [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh'));
    },
    /** 条目汇总：总数 / 逾期 / 今天 / 未来 / 已完成 / 连续天数等 */
    summary: async () => {
      ensureReview(this.app);
      reviewApp.ensure(this.app);
      const items = (await reviewApp.dataManager?.loadItems()) ?? [];
      const s = getSettings();
      const threshold = Number(s.reviewRThreshold) || DEFAULT_R_THRESHOLD;
      const w = typeof reviewApp.currentW === 'function' ? reviewApp.currentW() : DEFAULT_W;
      const cols = partitionQueue(items, threshold, w);
      return {
        ...computeStats(items),
        total: items.length,
        active: items.filter((i) => !i.completed).length,
        completed: items.filter((i) => i.completed).length,
        overdue: cols.overdue.length,
        today: cols.today.length,
        future: cols.future.length,
      };
    },
    /** 未来 N 天复习负载预测 */
    forecast: async (days = 30) => {
      ensureReview(this.app);
      reviewApp.ensure(this.app);
      const items = (await reviewApp.dataManager?.loadItems()) ?? [];
      const n = Number.isFinite(Number(days)) ? Math.max(1, Math.min(365, Math.round(Number(days)))) : 30;
      return forecastLoad(items, n);
    },
    /** 打开逾期条目（复用面板原有跳转逻辑） */
    openOverdue: async (): Promise<void> => {
      ensureReview(this.app);
      await openReviewPanel(this.app);
      await reviewApp.autoJumpOverdue();
    },
    /** 撤销上一次评级 */
    undoLastRating: async (): Promise<boolean> => {
      ensureReview(this.app);
      return reviewApp.undoLastRating();
    },
    /** 按笔记路径评级（与复习面板同一套排期） */
    ratePath: async (filePath: string, rating: 'again' | 'hard' | 'good' | 'easy'): Promise<{ ok: boolean; message?: string }> => {
      ensureReview(this.app);
      return reviewApp.markReview(filePath, rating);
    },
    /** 当前设置快照 */
    getSettings: () => ({ ...getSettings() }),
    /** 写入设置并落盘（与设置面板同一套保存） */
    setSettings: async (patch: Record<string, unknown>): Promise<{ ok: boolean }> => {
      if (patch && typeof patch === 'object') Object.assign(this.settings, patch);
      await this.saveSettings();
      return { ok: true };
    },
    /** 工作台联动（契约 v8）：按范围 / 牌组直接开始本轮；未来列只打开面板不提前复习 */
    startRound: async (opts: { scope?: string; deck?: string } = {}): Promise<{ started: boolean; message?: string }> => {
      ensureReview(this.app);
      await openReviewPanel(this.app);
      if (!opts.deck && opts.scope === 'future') {
        return { started: false, message: t('round.future') };
      }
      return reviewApp.startRoundFor(opts);
    },
    /** 工作台联动（契约 v7）：按卡片 id 评级（排期与面板内同一套） */
    rateCard: async (cardId: string, rating: 'again' | 'hard' | 'good' | 'easy'): Promise<{ ok: boolean; message?: string }> => {
      ensureReview(this.app);
      return reviewApp.rateCardById(cardId, rating);
    },
    /** 工作台联动：打开复习面板（卡片入口） */
    openPanel: async (): Promise<void> => {
      ensureReview(this.app);
      await openReviewPanel(this.app);
    },
    /** 工作台联动：打开做题练习（真实 AI 做题流程） */
    openQuizPractice: (): void => {
      ensureReview(this.app);
      openQuizPractice(this.app);
    },
    addCards: async (cards: ReviewCardInput[]): Promise<ReviewAddSummary> => {
      ensureReview(this.app);
      const api = getReviewPlanApi();
      if (!api) return { added: 0, exists: 0, notFound: Array.isArray(cards) ? cards.length : 0 };
      return api.addCards(cards);
    },
    /**
     * 统一制卡流程（契约 v5，2026-11-21）。
     *
     * 阅读器不再自己做界面：挑完内容把来源交过来，选方式 / 出题面（含挖空
     * 手工拖选）/ 确认 / 入库全在 Review 里做。老版本 Reader 仍可继续用
     * addCards 直接交卡。
     */
    openCardFlow: (opts: CardWizardOptions): void => {
      ensureReview(this.app);
      openCardWizardForAdd(this.app, opts);
    },
    /**
     * 从阅读器加入复习（契约 v6，2026-11-21）。
     *
     * Reader 的书内入口只把 bookId 交过来；选书、挑范围（按划线 / 按章节）、
     * 字数与每章上限、AI 挑重点，全在这个窗口里做。不给 bookId 就先列书。
     */
    openReaderFlow: (opts?: { bookId?: string }): void => {
      ensureReview(this.app);
      /* 走统一入口，而不是直接开挑内容窗：所有「加入复习」只有一个分流点
         （review/add-flow.ts），以后加来源不会又冒出一个旁路。 */
      void openAddToReviewFlow(this.app, { kind: 'reader', bookId: opts?.bookId });
    },
    hasNote: async (path: string): Promise<boolean> => {
      ensureReview(this.app);
      const api = getReviewPlanApi();
      return api ? api.hasNote(path) : false;
    },
    statusOf: async (paths: string[]): Promise<ReviewNoteStatus[]> => {
      ensureReview(this.app);
      const api = getReviewPlanApi();
      return api ? api.statusOf(paths) : [];
    },
    /** 划线卡额度：阅读器批量列表据此提前标「超出基础版上限」（契约 v2） */
    quota: async () => {
      ensureReview(this.app);
      const api = getReviewPlanApi();
      return api ? api.quota() : { used: 0, limit: 0, remaining: 0, full: false };
    },
    /**
     * 把 reader 老版本「以后都用这个方式」的勾选值迁到 Review 的「新卡默认方式」（契约 v4）。
     * 只由 reader 在启动时调一次；已设过具体方式的机器不覆盖。
     */
    setDefaultCardMethod: async (mode: string): Promise<void> => {
      ensureReview(this.app);
      const valid = ['flashcard', 'cloze', 'context', 'quiz', 'plain'];
      if (!valid.includes(mode)) return;
      const settings = getSettings();
      if (settings.reviewCardDefaultMethod && settings.reviewCardDefaultMethod !== 'manual') return;
      settings.reviewCardDefaultMethod = mode as CardMode;
      await saveSettings();
    },
    /** Reader 制卡时读这里，决定要不要弹选方式的那一屏（契约 v4） */
    defaultCardMethod: async (): Promise<CardMode | null> => {
      ensureReview(this.app);
      return defaultCardMethod(getSettings());
    },
    /** 打开独立原生页并高亮指定卡片（契约 v4）：reader 已加入的划线点「去复习」走这里。 */
    focusCard: async (key: string): Promise<void> => {
      ensureReview(this.app);
      await openReviewPanel(this.app);
      await uiManager?.focusCardKey(key);
    },
    /**
     * 把主界面嵌进 bz-reader 的「复习」页签（契约 v3，2026-11-19）。
     *
     * 与原生页（panel-view.ts）同形制：宿主给内容区容器与头栏动作栏，Review 只借 DOM，
     * 不碰 bz-reader 自己的页签栏。品牌/标题那行让位给宿主的页签文字，四颗图标外置到
     * 动作栏，点击仍走 bindPanelHead 原有的切页逻辑。返回的函数由宿主收场时调用。
     */
    embedInto: (host: HTMLElement, actionsHost: HTMLElement, onClose: () => void): (() => void) => {
      ensureReview(this.app);
      const ui = uiManager;
      if (!ui) return () => {};
      // 两个宿主都挂作用域锚点，scoped 样式（.bzrv-panel-host / .bzrv-icon-btn…）才命中；
      // host 还必须带 .bzrv-panel-host，popup 的 position:absolute 才相对它定位而不是更外层。
      markOwned(host);
      host.classList.add('bzrv-panel-host');
      markOwned(actionsHost);
      ui.mountInto(host);
      ui.popup?.classList.add('bzrv-embed');
      /* 登记嵌入宿主：轮询据此认为「面板在眼前」，不再弹常驻逾期通知压住宿主图标。
         必须在 showMain 之前登记，首次刷新就要生效。 */
      reviewApp.embeddedHost = host;
      /* 嵌入形态下通知让位到右下角（2026-11-19）：右上角是宿主头栏的页签
         与四颗图标，进度通知压上去会挡住点击。 */
      setNoticeEmbedded(true);
      /* 面板自己的右上角就有那四颗图标，常驻的逾期通知会正压在上面
         （z 更高、点击落在通知上）——与原生页 onOpen 同口径，进面板先收掉。 */
      reviewApp.hideOverdueNotice();
      // 面板里点关闭 / ESC 不再 detach 标签页，而是通知宿主切回书库页。
      ui.onRequestClose = onClose;
      ui.embeddedOnClose = onClose;
      ui.mountEmbedActions(actionsHost);
      void ui.showMain();
      /* 嵌入态宿主画的「复习」页签也承担回主列表：与独立页顶部页签同一语义。
         收场时一并解绑，离开复习页后点别处的同名元素不会再触发。 */
      const unbindStudyTab = bindStudyReviewTab(actionsHost, () => ui.goHome());
      let cleaned = false;
      const cleanup = () => {
        // 宿主离开页签与关开关可能都调一次：必须幂等，单例 UIManager 禁二次收场。
        if (cleaned) return;
        cleaned = true;
        unbindStudyTab();
        if (ui.embeddedCleanup === cleanup) ui.embeddedCleanup = null;
        ui.embeddedOnClose = null;
        ui.clearEmbed();
        /* 先解除「嵌入在眼前」登记：否则离开复习页后轮询仍以为面板开着，逾期通知再也不弹。 */
        if (reviewApp.embeddedHost === host) reviewApp.embeddedHost = null;
        setNoticeEmbedded(false);
        // releaseView 先清 onRequestClose 再 detachToBody + 隐藏，避开 hostedInView 下
        // hideMain → onRequestClose → cleanup → hideMain 的递归（与原生页 onClose 同路）。
        ui.releaseView();
        host.classList.remove('bzrv-panel-host');
      };
      ui.embeddedCleanup = cleanup;
      return cleanup;
    },
    /** 通用动作入口：按 action 调用本门面的任意方法（camelCase 或 kebab-case）；
     *  参数用 payload.args 传数组，常用动作支持命名参数。 */
    invoke: async (action: string, payload: Record<string, unknown> = {}) => {
      const p = payload && typeof payload === 'object' ? payload : {};
      const key = String(action ?? '').trim().replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
      const api = this.reviewApi as unknown as Record<string, unknown>;
      const text = (v: unknown): string => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
      let args: unknown[];
      switch (key) {
        case 'command': args = [text(p.id)]; break;
        case 'setSettings': args = [p.patch ?? p]; break;
        case 'forecast': args = [p.days ?? 30]; break;
        case 'startRound': args = [{ ...(typeof p.scope === 'string' && p.scope ? { scope: p.scope } : {}), ...(typeof p.deck === 'string' && p.deck ? { deck: p.deck } : {}) }]; break;
        case 'rateCard': args = [text(p.id ?? p.cardId), text(p.rating)]; break;
        case 'ratePath': args = [text(p.filePath ?? p.path), text(p.rating)]; break;
        case 'focusCard': args = [text(p.key)]; break;
        case 'addCards': args = [Array.isArray(p.cards) ? p.cards : []]; break;
        case 'openCardFlow': args = [p.opts ?? p]; break;
        case 'openReaderFlow': args = [{ ...(typeof p.bookId === 'string' && p.bookId ? { bookId: p.bookId } : {}) }]; break;
        case 'hasNote': args = [text(p.path)]; break;
        case 'statusOf': args = [Array.isArray(p.paths) ? p.paths : []]; break;
        case 'setDefaultCardMethod': args = [text(p.mode)]; break;
        case 'call': {
          const method = text(p.method).trim();
          if (!method || typeof api[method] !== 'function' || method === 'invoke') {
            return { ok: false, message: t('api.unsupported', { action }) };
          }
          args = Array.isArray(p.args) ? p.args : [];
          break;
        }
        default:
          if (Array.isArray(p.args)) args = p.args;
          else if ('arg' in p) args = [p.arg];
          else args = Object.keys(p).length ? [p] : [];
      }
      const method = key === 'call' ? text(p.method).trim() : key;
      const fn = api[method];
      if (!fn || typeof fn !== 'function' || method === 'invoke') {
        return { ok: false, message: t('api.unsupported', { action }) };
      }
      try {
        const value: unknown = await (fn as (...a: unknown[]) => unknown).apply(this.reviewApi, args);
        if (value && typeof value === 'object' && typeof (value as { ok?: unknown }).ok === 'boolean') {
          const r = value as { ok: boolean; message?: string; data?: unknown };
          return { ok: r.ok, ...(r.message ? { message: r.message } : {}), ...(r.data !== undefined ? { data: r.data } : {}) };
        }
        if (typeof value === 'boolean') {
          // hasNote 的 false 是查询结果（笔记未入复习），不是动作失败
          return method === 'hasNote' ? { ok: true, data: value } : { ok: value, data: value };
        }
        return value === undefined ? { ok: true } : { ok: true, data: value };
      } catch (e: unknown) {
        return { ok: false, message: e instanceof Error && e.message ? e.message : t('api.failed') };
      }
    },
    /** 动作清单：给新工作台组件做能力发现 */
    manifest: (): string[] => [
      'commands', 'command', 'items', 'decks', 'summary', 'forecast', 'openOverdue', 'undoLastRating', 'ratePath',
      'rateCard', 'startRound', 'focusCard', 'addCards', 'openCardFlow', 'openReaderFlow', 'openPanel',
      'openQuizPractice', 'hasNote', 'statusOf', 'quota', 'setDefaultCardMethod', 'defaultCardMethod', 'getSettings', 'setSettings', 'call',
    ],
  };

  async onload(): Promise<void> {
    /* 把本插件的真实目录注入 core：pluginRelDirOf 旧实现写死 bz 主插件目录，
       一旦有代码走它（如 bootstrapStorageDir）就会把路径算到 bz 那边去。 */
    setPluginRelDir(this.manifest.dir);
    this.licenseClosed = false;
    await this.loadSettings();
    setLicenseApiBase(this.settings.licenseApiBase || '');
    /* 停用标记也落正式数据：只清 localStorage 不该让「已判死」消失 */
    setRevokedBackend({
      read: () => this.settings.revokedMark,
      write: (raw) => {
        this.settings.revokedMark = raw;
        void this.saveData(this.settings);
      },
    });
    /* 界面语言：设置里的偏好优先（auto = 跟随 Obsidian），读不到宿主语言退回中文。
       必须在注册命令 / ribbon / 菜单之前定下来——这三类只在插件加载时求值一次。 */
    initLocale(isLocale(this.settings.language) ? this.settings.language : 'auto', hostLanguageCode());
    // 强调色：把落盘档位挂到 body，CSS 按 body[data-bzaccent] 选色；之后设置页切换会就地同步。
    applyAccent(this.settings.accent);

    // 样式作用域兜底：捕捉没走 markOwned 的自有节点（内联 HTML、第三方插入），
    // 给它们补上 data-bzrv，否则这些节点拿不到本插件的样式。
    this.register(installScopeGuard());

    /* 移动端可视视口（软键盘/旋屏）：`--bzrv-vvh` 与底部浮层让位全靠它。
       桌面调用也无害（媒体查询把内联高度挡在移动端之外）；卸载时 register 负责解绑。 */
    this.register(bindMobileViewport());

    setApp(this.app);
    setSettingsProvider(() => this.settings);
    setSettingsSaver(() => this.saveSettings());
    setLicenseClearer(() => this.clearLicense());
    setLicenseActions({
      activate: (code) => this.activateLicense(code),
      clear: () => this.clearLicense(),
      recheck: () => this.recheckRevoked(),
    });
    setAISettingsProvider(() => this.settings);
    /* 域代码里「去设置」的出口（核心只认「有人能开面板」，开哪页由这里定）。
       设置不再注册成原生设置页，而是主面板里的设置弹层——与 bz Reader 同形制：
       用户在哪儿用这个插件，就在哪儿改它的设置。 */
    /* anchorKey 2026-11-19 起生效：「去设置 AI」要直接落到 AI 那一组，
       而不是只把设置页打开让用户自己往下翻。 */
    setSettingsPanelOpener((_domainId, anchorKey) => {
      ensureReview(this.app);
      void uiManager?.openSettings(anchorKey);
    });

    /* 授权事实（封没封 / 为什么掉级 / 上次激活栽在哪）由 entitlement 算，
       这里负责写进 data.json——bz 的探针从那份文件读，它读不到内存。
       失败历史先灌回去：重启一次就看不出「他上次激活栽在哪」了。 */
    setLicenseFailHistory(this.settings.licenseActivateFail, this.settings.licenseActivateFailAt ?? 0);
    setLicenseFactsHook(() => {
      void this.syncLicenseFacts();
    });

    // 启动时静默验一次码（离线验签；试用码会再联网确认一次最新版）
    setPluginVersion(String(this.manifest?.version || ''));
    /* 验码不等完再铺界面：先在后台跑验签（试用码还有一次联网），同时把 ribbon、
       视图、右键菜单、全部命令和设置页注册掉，最后只等一次。命令回调都是点下去
       才读授权，提前注册不会让任何入口看到旧结论。 */
    const licenseTask = refreshLicense(this.settings.licenseKey);

    this.addRibbonIcon('calendar-check', t('ribbon.review'), () => {
      ensureReview(this.app);
      void openReviewPanel(this.app);
    });

    // 原生页形态（reviewPanelMode = native，默认）：面板住在一个普通标签页里
    this.registerView(REVIEW_VIEW_TYPE, (leaf) => new ReviewPanelView(leaf));

    /* P29：切换界面语言后同步已打开复习页的标签标题。
       标题来自 View#getDisplayText()，Obsidian 只在布局恢复时读一次——设置页切语言
       后页签会一直停在旧语言，得重开面板才变。这里订阅 i18n 的语言变化就地改名；
       onLocaleChange 返回退订函数，用 register(() => off()) 交给插件卸载收口。 */
    const offLocale = onLocaleChange(() => this.syncReviewViewTitles());
    this.register(() => offLocale());

    /* 笔记里选中一段文字 → 右键「加入复习」：独立使用这个插件时的主入口。
       Obsidian 把当前 editor 作为第二个参数交过来，直接用它取选区范围，
       不依赖 activeEditor 的时序（右键时它可能还没切换过来）。 */
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor) => {
        menu.addItem((item) => {
          item
            .setTitle(t('menu.addToReview'))
            .setIcon('plus-with-circle')
            .onClick(() => {
              void reviewAddSelection(this.app, editor);
            });
        });
      }),
    );

    /* 文件树右键「加入复习」（2026-11-21 用户口径）：只给文件夹与 .md 笔记
       加这一项，其它文件类型一概不出现。点下去不是直接写库——单篇进统一制卡
       流程，文件夹先弹「勾选哪几篇」再进同一个流程。 */
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        const isNote = file instanceof TFile && file.extension.toLowerCase() === 'md';
        const isFolder = file instanceof TFolder;
        if (!isNote && !isFolder) return;
        menu.addItem((item) => {
          item
            .setTitle(isFolder
              ? t('menu.addFolderToReview')
              : t('menu.addToReview'))
            .setIcon('plus-with-circle')
            .onClick(() => {
              void reviewAddPath(this.app, file.path, isFolder);
            });
        });
      }),
    );

    const withReview =
      (fn: (app: typeof this.app) => void | Promise<void>) =>
      () => {
        ensureReview(this.app);
        void fn(this.app);
      };

    this.addCommand({
      id: 'review-open',
      name: t('cmd.open'),
      callback: withReview((app) => openReviewPanel(app)),
    });
    this.addCommand({
      id: 'review-start',
      name: t('cmd.start'),
      callback: withReview((app) => reviewStart(app)),
    });
    this.addCommand({
      id: 'review-add',
      name: t('cmd.addCurrent'),
      callback: withReview((app) => reviewAddCurrent(app)),
    });
    this.addCommand({
      id: 'review-add-reader',
      name: t('cmd.addFromReader'),
      callback: withReview((app) => openAddToReviewFlow(app, { kind: 'reader' })),
    });
    /* 选中一段文字就能做成一张卡（2026-11-15）。走 editorCallback：只有在笔记里
       有光标时才可用，菜单里不会出现一颗点了没反应的命令。 */
    this.addCommand({
      id: 'review-add-selection',
      name: t('cmd.addSelection'),
      editorCallback: () => {
        void reviewAddSelection(this.app);
      },
    });
    this.addCommand({
      id: 'review-remove',
      name: t('cmd.removeCurrent'),
      callback: withReview((app) => reviewRemoveCurrent(app)),
    });
    this.addCommand({
      id: 'review-overdue',
      name: t('cmd.jumpOverdue'),
      callback: withReview((app) => reviewJumpOverdue(app)),
    });
    this.addCommand({
      id: 'review-rate',
      name: t('cmd.rate'),
      callback: withReview((app) => reviewMarkDialog(app)),
    });
    this.addCommand({
      id: 'review-undo',
      name: t('cmd.undo'),
      callback: withReview(async () => {
        const { reviewApp } = await import('./review/app');
        await reviewApp.undoLastRating();
      }),
    });
    this.addCommand({
      id: 'review-force',
      name: t('cmd.reviewAll'),
      callback: withReview(async () => {
        const { reviewApp } = await import('./review/app');
        await reviewApp.startRoundSprint({ force: true });
      }),
    });
    this.addCommand({
      id: 'review-set-date',
      name: t('cmd.setNextDate'),
      callback: withReview(async (app) => {
        const { openNextDateDialog } = await import('./review/next-date');
        await openNextDateDialog(app, app.workspace.getActiveFile());
      }),
    });
    this.addCommand({
      id: 'review-import-md',
      name: t('cmd.importMd'),
      callback: withReview(async (app) => {
        const file = app.workspace.getActiveFile();
        if (!file) {
          return;
        }
        const { parseMarkdownCards } = await import('./review/md-cards');
        const { importCardsFromMarkdown } = await import('./review/backup-io');
        const { reviewApp } = await import('./review/app');
        const { notice } = await import('./core/notice');
        reviewApp.ensure(app);
        const cards = parseMarkdownCards(await app.vault.cachedRead(file), file.path, file.basename);
        if (!cards.length) {
          notice(t('notice.importMd.empty'), 'warning');
          return;
        }
        const res = await importCardsFromMarkdown(reviewApp.dataManager!, cards);
        const detail = res.overLimitMessage
          ? `${locale() === 'zh' ? '。' : '. '}${res.overLimitMessage}`
          : res.rejected
            ? t('notice.importMd.atLimit')
            : '';
        const summary =
          t('notice.importMd.done', { added: res.added }) +
          (res.skipped ? t('notice.importMd.skipped', { skipped: res.skipped }) : '') +
          detail;
        notice(summary, res.overLimitMessage || res.rejected ? 'warning' : res.added ? 'success' : 'warning');
        void reviewApp.refreshPanel();
      }),
    });
    this.addCommand({
      id: 'review-import-anki',
      name: t('cmd.importAnki'),
      callback: withReview(async (app) => {
        const { importAnkiFromPicker } = await import('./review/anki-import');
        const { reviewApp } = await import('./review/app');
        reviewApp.ensure(app);
        await importAnkiFromPicker(app, reviewApp.dataManager!);
      }),
    });
    for (const [id, label, kind] of [
      ['review-export', t('cmd.exportBackup'), 'json'],
      ['review-export-csv', t('cmd.exportCsv'), 'csv'],
    ] as const) {
      this.addCommand({
        id,
        name: label,
        callback: withReview(async (app) => {
          const { exportBackupFile } = await import('./review/backup-io');
          const { reviewApp } = await import('./review/app');
          const { notice } = await import('./core/notice');
          reviewApp.ensure(app);
          const items = await reviewApp.dataManager!.loadItems();
          const path = await exportBackupFile(app, items, kind);
          notice(t('notice.exportBackup.done', { n: items.length, path }), 'success');
        }),
      });
    }
    this.addCommand({
      id: 'review-restore',
      name: t('cmd.restoreBackup'),
      callback: withReview(async (app) => {
        const { openRestoreDialog } = await import('./review/backup-dialog');
        await openRestoreDialog(app);
      }),
    });
    this.addCommand({
      id: 'review-backup',
      name: t('cmd.backupHistory'),
      callback: withReview(async (app) => {
        const { openBackupHistoryDialog } = await import('./review/backup-history-dialog');
        await openBackupHistoryDialog(app);
      }),
    });
    this.addCommand({
      id: 'review-forecast',
      name: t('cmd.forecast'),
      callback: withReview(async (app) => {
        const { reviewApp } = await import('./review/app');
        const { forecastLoad } = await import('./review/queue');
        const { openForecastDialog } = await import('./review/forecast-dialog');
        reviewApp.ensure(app);
        const items = await reviewApp.dataManager!.loadItems();
        openForecastDialog(app, forecastLoad(items, 30));
      }),
    });
    this.addCommand({
      id: 'review-achievements',
      name: t('cmd.achievements'),
      callback: () => {
        void (async () => {
          /* 这条命令是唯一没走 withReview 的：enableAutoNotify=false 且面板从未打开时
             uiManager 还是 null，openAchievements 会被可选链吞掉、点了没反应。先初始化。 */
          ensureReview(this.app);
          const { uiManager } = await import('./review/index');
          await uiManager?.openAchievements();
        })();
      },
    });
    this.addCommand({
      id: 'review-export-stats',
      name: t('cmd.exportStats'),
      callback: withReview(async (app) => {
        const { reviewApp } = await import('./review/app');
        const { exportStatsCsv } = await import('./review/export-actions');
        const { notice } = await import('./core/notice');
        reviewApp.ensure(app);
        const items = await reviewApp.dataManager!.loadItems();
        notice(t('notice.exportStats.done', { path: await exportStatsCsv(app, items) }), 'success');
      }),
    });
    this.addCommand({
      id: 'review-export-cards',
      name: t('cmd.exportCards'),
      callback: withReview(async (app) => {
        const { reviewApp } = await import('./review/app');
        const { exportCardsMarkdown } = await import('./review/export-actions');
        const { notice } = await import('./core/notice');
        reviewApp.ensure(app);
        const items = await reviewApp.dataManager!.loadItems();
        const path = await exportCardsMarkdown(app, items);
        notice(t('notice.exportCards.done', { path }), 'success');
      }),
    });
    this.addCommand({
      id: 'review-report',
      name: t('cmd.report'),
      callback: withReview((app) => openReviewReport(app)),
    });
    this.addCommand({
      id: 'review-book-report',
      name: t('cmd.bookReport'),
      callback: withReview((app) => openReviewBooks(app)),
    });
    this.addCommand({
      id: 'review-card-manager',
      name: t('cmd.cardManager'),
      callback: withReview((app) => openReviewCardManager(app)),
    });
    this.addCommand({
      id: 'review-export-book-report',
      name: t('cmd.exportBookReport'),
      callback: withReview(async (app) => {
        const { notice } = await import('./core/notice');
        try {
          const { reviewApp } = await import('./review/app');
          const { exportBookReportMarkdown } = await import('./review/export-actions');
          reviewApp.ensure(app);
          const items = await reviewApp.dataManager!.loadItems();
          const path = await exportBookReportMarkdown(app, items);
          notice(
            path ? t('notice.exportBookReport.done', { path }) : t('notice.exportBookReport.empty'),
            path ? 'success' : 'warning'
          );
        } catch (e) {
          const { notifyActionError } = await import('./core/notice');
          notifyActionError(e, t('notice.exportBookReport.action'));
        }
      }),
    });
    this.addCommand({
      id: 'review-quiz',
      name: t('cmd.quiz'),
      callback: withReview((app) => openQuizPractice(app)),
    });

    for (const [id, name, rating] of [
      ['review-again', t('cmd.rateAgain'), 'again'],
      ['review-hard', t('cmd.rateHard'), 'hard'],
      ['review-good', t('cmd.rateGood'), 'good'],
      ['review-easy', t('cmd.rateEasy'), 'easy'],
    ] as const) {
      this.addCommand({
        id,
        name,
        callback: withReview((app) => reviewMarkRating(app, rating)),
      });
    }

    /* 没装 bz 就不注册命令：命令面板和设置页同一口径，不给人一条点了只会报错的入口 */
    if (isBzPluginEnabled(this.app)) {
      this.addCommand({
        id: 'review-migrate-bz',
        name: t('cmd.migrateBz'),
        callback: () => importFromBzWithConfirm(this.app, this.settings),
      });
    }

    /* 原生设置页门牌（2026-11-26 加回）：只放一行「打开设置面板」按钮，点了
       先收宿主设置 Modal，再按 Reader 有没有开内嵌复习页分流（见 settings-tab.ts）。
       真正的设置仍在主面板内置的「设置」页，这层不重复一份。 */
    this.addSettingTab(new BzReviewSettingTab(this.app, this));

    /* 界面都注册完了再收验码的尾：这会儿验签（试用码还有一次联网）多半已经跑完。
       停用名单核对要读写验码后的授权事实，所以排在它后面，仍然不阻塞启动。 */
    await licenseTask;
    /* 离线宽限：只读缓存策略，不发网络；0=不限制时是空操作。
       startup=true：-1（每次启动必须联网）等 1.5 秒后的核对结果，不在首屏先锁。 */
    this.applyOfflinePolicy(Date.now(), { startup: true });
    this.applyMinVersionPolicy(this.currentLicensePolicy() ?? undefined);
    /* 在线授权：有码就后台报一次；不 await——服务不可达不能让首帧等 5 秒。 */
    window.setTimeout(() => void this.reportLicenseCheck(), 1500);
    if ((this.settings.licensePendingDeactivate || []).length) {
      window.setTimeout(() => void this.flushPendingDeactivate(), 2000);
    }
    this.scheduleLicenseCheck();
    /* 授权服务地址在线配置（docs/license.json）：缓存 24 小时，过期后台拉一次。 */
    if (Date.now() - (this.settings.licenseApiBaseAt || 0) > LICENSE_CONFIG_TTL_MS) {
      void this.refreshLicenseApiBase();
    }
    /* 检查更新（2026-11-22）：默认自动查，24 小时最多一次，有新版弹一次。
       与试用码共用同一份「最新版」缓存，不重复联网。 */
    void this.checkUpdateInBackground();
    /* 三源探活（2026-11-29）：GitHub / 反代 / 码云各打一次，结果缓存十分钟。
       不 await——它只给后面的取数排雷，不影响首帧。 */
    void probeSources();
    /* 支持者与在线配置（2026-11-29）：**只有成功拉到才缓存 24 小时**，
       失败不写时间戳，上次没拉到的用户下次启动会自动再试。不 await。 */
    void refreshPatrons();
    void refreshBzrData();

    this.app.workspace.onLayoutReady(() => {
      if (this.settings.enableAutoNotify !== false) ensureReview(this.app);
      // 开发辅助：测试库数据目录里放了 debug-open.json 就自动直达对应命令（没有则静默）
      devAutoOpen(this.app, this.settings.storagePath);
    });
  }

  /**
   * P29：把已打开复习页的标签标题改成当前语言。
   *
   * Obsidian 的页签标题是布局恢复时读 `getDisplayText()` 的缓存，语言切换不会重读。
   * 这里直接改页签标题节点的文本（`tabHeaderEl` 是宿主的页签容器，运行时存在）；
   * 再调一次 `workspace.updateOptions()` 让宿主有机会刷新其它依赖语言的外壳文案。
   * 拿不到页签节点时不强制重建视图——重建会丢面板状态，宁可不改。
   */
  private syncReviewViewTitles(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)) {
      const header = (leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
      const titleEl = header?.querySelector<HTMLElement>('.workspace-tab-header-inner-title');
      if (titleEl) titleEl.textContent = t('view.review');
    }
    this.app.workspace.updateOptions();
  }

  onunload(): void {
    this.licenseClosed = true;
    if (this.licenseCheckTimer !== null) {
      window.clearInterval(this.licenseCheckTimer);
      this.licenseCheckTimer = null;
    }
    setLicenseActions(null);
    unloadReview();
    /* 卸载后 entitlement 还活着（模块级单例），它再触发落盘就是对着已卸载的实例
       写文件：把钩子摘掉。重载时 onload 会重新注册。 */
    setLicenseFactsHook(null);
    /* 原生页：插件卸了，挂在工作区里的标签页也要一起摘（否则留下一个空白 tab）。
       unloadReview 里 uiManager.destroy() 已先把 onRequestClose 置空，此时 detach
       触发的视图 onClose 不会再反向操作已销毁的面板。 */
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)) {
      leaf.detach();
    }
  }

  async loadSettings(): Promise<void> {
    const loaded: unknown = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded && typeof loaded === 'object' ? loaded : {});
    /* 2026-12-12：旧「单选占比」配置已收口为固定题型比例，落盘里的残留键一并清掉，
       不留两套口径（新设置 quizReviewScope 只管复习取题数量）。 */
    delete (this.settings as unknown as Record<string, unknown>).quizSingleShare;
    /* 自动加入 2026-12-04 重做：旧「目录数组 + 全局排除数组」在这里一次性迁成
       目录对象（稳定 id）+ 例外记录（挂目录）。迁移结果写回，之后运行期只认新结构；
       旧字段同步镜像一版，降级回旧版本时不丢目录与例外。 */
    if (migrateAutoSettings(this.settings)) {
      await this.saveData(this.settings);
    }
    /* data.json 被清掉 / 删目录重装时从 localStorage 镜像把码拿回来。
       镜像里只有码原文，启动时仍走 refreshLicense 真验签——塞假码没用。 */
    if (!this.settings.licenseKey) {
      const mirrored = readLicenseMirror(localStorageOf());
      if (mirrored) {
        this.settings.licenseKey = mirrored;
        await this.saveData(this.settings); // 顺手写回 data.json，下次不必再借镜像
      }
    }
    /* 可信时间：先把 data.json 里的高水位灌回来，再把「现在」顶上去。
       两处存储互为备份——只清 localStorage 或只清 data.json，都不会让
       系统时钟往回拨变成「时间倒流」。 */
    seedClock(this.settings.licenseSeenAt ?? 0);
    noteSeen(Date.now());
  }

  async saveSettings(): Promise<void> {
    /* 高水位跟着设置一起落盘：localStorage 是另一份，两边同时写。 */
    this.settings.licenseSeenAt = clockSeenAt();
    await this.saveData(this.settings);
    writeLicenseMirror(localStorageOf(), this.settings.licenseKey);
    resetAIProviderCache();
  }

  /** 在线授权：设备安装标识（首次生成后落盘，服务端按它认设备名额） */
  private ensureLicenseInstallId(): string {
    const cur = String(this.settings.licenseInstallId || '').trim();
    if (cur) return cur;
    let next = '';
    try {
      next = crypto.randomUUID();
    } catch {
      next = '';
    }
    if (!next) next = `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    this.settings.licenseInstallId = next;
    void this.saveData(this.settings);
    return next;
  }

  /** 在线授权：随机库标识（不是库名 / 路径，只用于按库定向公告） */
  private ensureLicenseVaultId(): string {
    const cur = String(this.settings.licenseVaultId || '').trim();
    if (cur) return cur;
    let next = '';
    try {
      next = crypto.randomUUID();
    } catch {
      next = '';
    }
    if (!next) next = `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    this.settings.licenseVaultId = next;
    void this.saveData(this.settings);
    return next;
  }

  /** 在线授权请求的公共环境信息；库名只给管理台辨认，不参与判定。 */
  private licenseMeta(installId: string) {
    let vaultLabel = '';
    try {
      vaultLabel = String(this.app.vault.getName() || '');
    } catch {
      vaultLabel = '';
    }
    return licenseApiMeta(
      installId,
      String(this.manifest?.version || ''),
      this.ensureLicenseVaultId(),
      vaultLabel,
    );
  }

  /** 这次请求没拿到「授权结论」，而是接口本身没走通：断网 / 超时 / 5xx / 地址失效。 */
  private licenseEndpointUnavailable(res: LicenseApiResult): boolean {
    const err = res.error || '';
    return (
      err === 'offline' ||
      err === 'timeout' ||
      err === 'server_error' ||
      err === 'server_misconfigured' ||
      /^http_\d+$/.test(err)
    );
  }

  /** 上次 check 缓存的策略；离线时也能读，不依赖网络。 */
  private currentLicensePolicy(): LicensePolicy | undefined {
    const raw = this.settings.licensePolicy;
    if (!raw || typeof raw !== 'object') return undefined;
    const p = raw as Partial<LicensePolicy>;
    if (typeof p.version !== 'number') return undefined;
    return {
      version: p.version,
      requireOnlineActivation: p.requireOnlineActivation !== false,
      offlineGraceDays: Number(p.offlineGraceDays) || 0,
      enforceRevocation: p.enforceRevocation !== false,
      announcementsEnabled: p.announcementsEnabled !== false,
      backfillEnabled: p.backfillEnabled !== false,
      checkIntervalHours: Math.max(1, Number(p.checkIntervalHours) || 6),
      minPluginVersion: String(p.minPluginVersion || ''),
    };
  }

  /**
   * 按缓存策略算离线宽限；0=不限制，-1=每次启动必须联网，>0=天数。
   * startup=true 时 -1 先不锁，沿用上次状态，等 reportLicenseCheck 结果。
   */
  private applyOfflinePolicy(now = Date.now(), opts: { startup?: boolean } = {}): boolean {
    const p = this.currentLicensePolicy();
    const hasLicense = Boolean(currentLicenseCode());
    let blocked = false;
    if (hasLicense && p && p.offlineGraceDays !== 0) {
      const last = Number(this.settings.licenseLastCheckAt) || 0;
      if (p.offlineGraceDays < 0) {
        blocked = !opts.startup;
      } else {
        blocked = !last || now - last > p.offlineGraceDays * 24 * 60 * 60 * 1000;
      }
    }
    const before = getLicenseState().offlineBlocked === true;
    setOfflinePolicyBlock(blocked);
    return blocked !== before;
  }

  /** 服务端策略要求的最低版本：当前版本低于门槛时临时关闭高级功能。 */
  private applyMinVersionPolicy(policy?: LicensePolicy): boolean {
    const min = String(policy?.minPluginVersion || '').trim();
    const now = String(this.manifest?.version || '').trim();
    const blocked = Boolean(min && now && compareVersions(now, min) < 0);
    const before = getLicenseState().minVersionBlocked === true;
    setMinVersionBlock(blocked);
    return blocked !== before;
  }

  /** 缓存服务端策略；值变了才落盘，并按新的 check 间隔重排定时器。 */
  private rememberLicensePolicy(policy?: LicensePolicy): boolean {
    if (!policy) return false;
    const minChanged = this.applyMinVersionPolicy(policy);
    const prev = JSON.stringify(this.settings.licensePolicy ?? null);
    const next = JSON.stringify(policy);
    if (prev === next) return minChanged;
    this.settings.licensePolicy = policy;
    this.settings.licensePolicyAt = Date.now();
    void this.saveData(this.settings);
    if (this.licenseCheckTimer !== null) {
      window.clearInterval(this.licenseCheckTimer);
      this.licenseCheckTimer = null;
      this.scheduleLicenseCheck();
    }
    return minChanged;
  }

  /** 授权态变化：同步探针事实并让设置页状态行重绘。 */
  private notifyLicenseChanged(): void {
    void this.syncLicenseFacts();
    try {
      document.dispatchEvent(new Event('bz-review:license-changed', { bubbles: true }));
    } catch {
      /* 无 document 的纯函数测试环境：忽略 */
    }
  }

  /** 服务端公告 → 现有公告弹窗的数据形状。 */
  private licenseNoticeToAnnouncement(n: LicenseNotice): BzrAnnouncement {
    const blocks: BzrAnnouncementBlock[] = [{ type: 'text', text: { zh: n.body, en: n.body } }];
    if (n.actionUrl) {
      blocks.push({
        type: 'link',
        text: {
          zh: n.actionLabel || t('announce.licenseOpen'),
          en: n.actionLabel || t('announce.licenseOpen'),
        },
        href: n.actionUrl,
      });
    }
    return {
      id: `license:${n.id}`,
      title: n.title ? { zh: n.title, en: n.title } : { zh: t('announce.licenseNotice'), en: t('announce.licenseNotice') },
      blocks,
      severity: n.severity,
      dismissible: n.dismissible,
    };
  }

  /** 只弹一条优先级最高的未读公告；once=false 的不记账，下次 check 还会出现。 */
  private async maybeShowLicenseNotice(notices?: LicenseNotice[]): Promise<void> {
    if (this.licenseClosed || this.licenseNoticeBusy || !notices?.length) return;
    const seen = new Set(this.settings.licenseNoticeSeenIds || []);
    const next = notices
      .filter((n) => n && n.id && !seen.has(n.id))
      .sort((a, b) => b.priority - a.priority)[0];
    if (!next) return;
    this.licenseNoticeBusy = true;
    try {
      if (next.once) {
        this.settings.licenseNoticeSeenIds = [...(this.settings.licenseNoticeSeenIds || []), next.id].slice(-80);
        await this.saveData(this.settings);
      }
      openAnnouncementDialog(this.licenseNoticeToAnnouncement(next));
    } finally {
      this.licenseNoticeBusy = false;
    }
  }

  /** 按策略里的 checkIntervalHours 定时上报；卸载时清掉。 */
  private scheduleLicenseCheck(): void {
    if (this.licenseCheckTimer !== null || this.licenseClosed) return;
    const hours = Math.max(1, this.currentLicensePolicy()?.checkIntervalHours ?? 6);
    this.licenseCheckTimer = window.setInterval(
      () => void this.reportLicenseCheck(),
      hours * 60 * 60 * 1000,
    );
  }

  /**
   * 已激活用户启动后上报一次并定期再报：服务端返回 revoked / policy / notices 都就地生效。
   * 在线接口不可达时才退回旧停用名单备用核对。
   */
  private async reportLicenseCheck(
    opts: { legacyFallback?: boolean } = {},
  ): Promise<'hit' | 'clear' | 'expired' | 'unknown' | 'unavailable'> {
    if (this.licenseClosed) return 'unknown';
    const code = currentLicenseCode();
    if (!code) return 'unknown';
    const meta = this.licenseMeta(this.ensureLicenseInstallId());
    let res = await checkOnline(code, meta);
    if (this.licenseClosed) return 'unknown';
    let uiChanged = this.rememberLicensePolicy(res.policy);

    if (this.licenseEndpointUnavailable(res)) {
      const moved = await this.refreshLicenseApiBase({ gapMs: 0, timeoutMs: 4000, budgetMs: 6000 });
      if (this.licenseClosed) return 'unknown';
      if (moved) {
        res = await checkOnline(code, meta);
        if (this.licenseClosed) return 'unknown';
        uiChanged = this.rememberLicensePolicy(res.policy) || uiChanged;
      }
    }

    if (this.licenseEndpointUnavailable(res)) {
      if (res.error === 'offline' || res.error === 'timeout') {
        if (this.applyOfflinePolicy()) uiChanged = true;
      } else {
        console.warn('[bz-review] online license check:', res.error || 'failed');
      }
      if (opts.legacyFallback !== false) this.watchRevoked();
      if (uiChanged) this.notifyLicenseChanged();
      return 'unavailable';
    }

    let effective = res;
    if (res.ok && res.known === false) {
      const policy = res.policy ?? this.currentLicensePolicy();
      if (policy?.backfillEnabled !== false) {
        const bf = await backfillOnline(code, meta);
        if (this.licenseClosed) return 'unknown';
        uiChanged = this.rememberLicensePolicy(bf.policy) || uiChanged;
        if (bf.ok || bf.revoked || bf.error === 'revoked' || bf.status === 'revoked') {
          effective = bf;
        } else if (!this.licenseEndpointUnavailable(bf)) {
          console.warn('[bz-review] license backfill:', bf.error);
        }
      }
      if (effective === res) {
        if (uiChanged) this.notifyLicenseChanged();
        return 'unknown';
      }
    }

    if (effective.revoked || effective.error === 'revoked' || effective.status === 'revoked') {
      const at = Date.parse(effective.serverTime || '') || Date.now();
      markRevoked(code, at, 'server');
      markRevokedChecked(Date.now());
      noteRevoked();
      await this.saveData(this.settings);
      notice(t('notice.license.revoked', { id: effective.codeId || getLicenseState().licenseId || '' }), 'error');
      const ban = effective.notice || (effective.notices || []).find((n) => n.severity === 'error');
      await this.maybeShowLicenseNotice(ban ? [ban] : effective.notices);
      this.notifyLicenseChanged();
      return 'hit';
    }

    if (effective.ok) {
      if (effective.known !== false) confirmLicenseActiveByServer(Date.now());
      this.settings.licenseLastCheckAt = Date.now();
      await this.saveData(this.settings);
      setOfflinePolicyBlock(false);
      if (effective.notices?.length) await this.maybeShowLicenseNotice(effective.notices);
      if (uiChanged) this.notifyLicenseChanged();
      return effective.status === 'expired' ? 'expired' : 'clear';
    }

    console.warn('[bz-review] online license check:', effective.error || 'failed');
    if (uiChanged) this.notifyLicenseChanged();
    return 'unknown';
  }

  /** 拉一次在线授权地址配置（docs/license.json）并落到插件数据；返回地址是否真的变了。 */
  private async refreshLicenseApiBase(opts?: RefreshConfigOpts): Promise<boolean> {
    const before = currentLicenseApiBase();
    const res = await refreshLicenseApiConfig(opts);
    if (!res.ok) return false;
    const next = setLicenseApiBase(res.apiBase);
    this.settings.licenseApiBase = next === DEFAULT_LICENSE_API_BASE ? '' : next;
    this.settings.licenseApiBaseAt = Date.now();
    void this.saveData(this.settings);
    return next !== before;
  }

  /**
   * 激活码唯一入口：在线服务端先行（验签 / 封禁 / 设备上限）；
   * 服务端只做复核与落盘；接口本身不可达才按策略决定是否退回旧版本地激活。
   */
  async activateLicense(code: string): Promise<{ ok: boolean; message: string; revoked?: boolean }> {
    const clean = String(code || '').trim();
    if (!clean) return { ok: false, message: t('lic.noCode') };
    const meta = this.licenseMeta(this.ensureLicenseInstallId());
    let online = await activateOnline(clean, meta);
    this.rememberLicensePolicy(online.policy);

    if (this.licenseEndpointUnavailable(online)) {
      const moved = await this.refreshLicenseApiBase({ gapMs: 0, timeoutMs: 4000, budgetMs: 6000 });
      if (moved) {
        online = await activateOnline(clean, meta);
        this.rememberLicensePolicy(online.policy);
      }
      if (this.licenseEndpointUnavailable(online)) {
        const policy = this.currentLicensePolicy();
        if (policy?.requireOnlineActivation !== false) {
          console.warn('[bz-review] online license unavailable; offline activation not allowed:', online.error);
          return {
            ok: false,
            message:
              online.error === 'offline' || online.error === 'timeout'
                ? t('lic.needOnline')
                : t('lic.sourceUnreachable'),
          };
        }
        console.warn('[bz-review] online license unavailable, falling back to local activation:', online.error);
        return this.activateLicenseFallback(clean);
      }
    }

    if (!online.ok && online.error === 'code_not_found') {
      const bf = await backfillOnline(clean, meta);
      this.rememberLicensePolicy(bf.policy);
      if (this.licenseEndpointUnavailable(bf)) {
        console.warn('[bz-review] online license backfill unavailable:', bf.error);
        return {
          ok: false,
          message:
            bf.error === 'offline' || bf.error === 'timeout'
              ? t('lic.needOnline')
              : t('lic.sourceUnreachable'),
        };
      }
      online = bf;
    }

    const revokedVerdict = online.revoked || online.error === 'revoked' || online.status === 'revoked';
    const revocationIgnored =
      revokedVerdict && (online.policy ?? this.currentLicensePolicy())?.enforceRevocation === false;
    if (revocationIgnored) {
      online = { ...online, ok: true, error: undefined, status: 'active', revoked: undefined, notice: undefined, notices: [] };
    }
    if (revokedVerdict && !revocationIgnored) {
      markRevoked(clean, Date.parse(online.serverTime || '') || Date.now(), 'server');
      if (currentLicenseCode() === clean) {
        noteRevoked();
        await this.saveData(this.settings);
      }
      const ban = online.notice || (online.notices || []).find((n) => n.severity === 'error');
      notice(t('notice.license.revoked', { id: online.codeId || getLicenseState().licenseId || '' }), 'error');
      await this.maybeShowLicenseNotice(ban ? [ban] : []);
      this.notifyLicenseChanged();
      return { ok: false, message: t('lic.revoked'), revoked: true };
    }

    if (!online.ok) {
      if (online.error === 'max_activations' || online.status === 'device_limit') {
        return { ok: false, message: t('lic.deviceLimit', { max: online.maxAct ?? 0 }) };
      }
      if (online.error === 'expired' || online.status === 'expired') {
        return {
          ok: false,
          message: t('lic.expired', {
            date: online.exp ? new Date(online.exp).toLocaleDateString() : '',
          }),
        };
      }
      if (online.error === 'code_not_found') return { ok: false, message: t('lic.codeNotFound') };
      if (online.error === 'invalid_code_format' || online.error === 'code_required') {
        return { ok: false, message: t('lic.badFormat') };
      }
      return { ok: false, message: t('lic.invalid') };
    }

    const local = await applyOnlineActivation(clean);
    if (!local.ok) return local;
    const now = Date.now();
    confirmLicenseActiveByServer(now);
    this.settings.licenseLastCheckAt = now;
    this.settings.licenseKey = clean;
    setOfflinePolicyBlock(false);
    this.applyMinVersionPolicy(this.currentLicensePolicy());
    const notices = [...(online.notices || [])];
    if (online.notice) notices.push(online.notice);
    await this.saveSettings();
    await this.syncLicenseFacts();
    await this.maybeShowLicenseNotice(notices);
    this.notifyLicenseChanged();
    return local;
  }

  /** 在线接口连不上时的退路：纯本地激活（验签 → 停用名单 → 试用码最新版检查 → 落盘）。 */
  private async activateLicenseFallback(
    clean: string,
  ): Promise<{ ok: boolean; message: string; revoked?: boolean }> {
    const res = await activateLicenseOf(clean);
    if (!res.ok) return res;
    this.settings.licenseKey = clean;
    await this.saveSettings();
    await this.syncLicenseFacts();
    this.notifyLicenseChanged();
    return res;
  }

  /**
   * 设置页「注销」按钮：清授权状态 + 落盘码 + localStorage 镜像一起清；
   * 释放服务端设备名额，接口不可用先记入 pending 下次启动补发。
   */
  async clearLicense(): Promise<boolean> {
    const beforeCode = String(this.settings.licenseKey || currentLicenseCode() || '').trim();
    const beforeInstall = this.ensureLicenseInstallId();
    const had = clearLicenseOf();
    setOfflinePolicyBlock(false);
    setMinVersionBlock(false);
    if (!had) return false;
    if (beforeCode) this.queuePendingDeactivate(beforeCode, beforeInstall);
    this.settings.licenseKey = '';
    await this.saveSettings();
    void this.flushPendingDeactivate();
    await this.syncLicenseFacts();
    this.notifyLicenseChanged();
    return true;
  }

  /** 设置页「核对」：在线优先，在线接口不可达才退回旧停用名单。 */
  async recheckRevoked(): Promise<'hit' | 'clear' | 'expired' | 'unknown' | 'skipped'> {
    const code = currentLicenseCode();
    if (!code) return 'unknown';
    const online = await this.reportLicenseCheck({ legacyFallback: false });
    if (online === 'hit') return 'hit';
    if (online === 'expired') {
      const v = getLicenseState();
      notice(
        t('lic.expired', { date: v.exp ? new Date(v.exp).toLocaleDateString() : '' }),
        'error',
      );
      this.notifyLicenseChanged();
      return 'expired';
    }
    if (online === 'clear') {
      notice(t('notice.license.rechecked'));
      this.notifyLicenseChanged();
      return 'clear';
    }
    if (online !== 'unavailable') {
      notice(t('notice.license.recheckFailed'), 'error');
      this.notifyLicenseChanged();
      return 'unknown';
    }

    const verdict = await refreshRevoked(code, { force: true });
    if (verdict === 'hit') {
      noteRevoked();
      notice(t('notice.license.revoked', { id: getLicenseState().licenseId || '' }), 'error');
    } else if (verdict === 'clear') {
      clearRevokedMark();
      notice(t('notice.license.rechecked'));
    } else {
      notice(
        t(
          revokedLastFailure() === 'offline'
            ? 'notice.license.recheckOffline'
            : 'notice.license.recheckSource',
        ),
        'error',
      );
    }
    this.notifyLicenseChanged();
    return verdict;
  }

  /** 记一条待释放的设备名额（清除授权时调用；去重，最多留最近 5 条）。 */
  queuePendingDeactivate(code: string, installId: string): void {
    const clean = String(code || '').trim();
    if (!clean) return;
    const entry = { code: clean, installId: String(installId || '').trim() };
    const list = Array.isArray(this.settings.licensePendingDeactivate)
      ? this.settings.licensePendingDeactivate
      : [];
    const next = list.filter((x) => !(x && x.code === entry.code && x.installId === entry.installId));
    next.push(entry);
    this.settings.licensePendingDeactivate = next.slice(-5);
  }

  /** 补发待释放的设备名额；接口不可用就留着，下次启动再试。 */
  async flushPendingDeactivate(): Promise<void> {
    const list = Array.isArray(this.settings.licensePendingDeactivate)
      ? [...this.settings.licensePendingDeactivate]
      : [];
    if (!list.length) return;
    const removed = new Set<string>();
    for (const item of list) {
      if (!item || !item.code) continue;
      const res = await deactivateOnline(
        item.code,
        this.licenseMeta(item.installId || this.ensureLicenseInstallId()),
      );
      if (res.ok || !this.licenseEndpointUnavailable(res)) removed.add(`${item.installId}\n${item.code}`);
    }
    if (!removed.size) return;
    this.settings.licensePendingDeactivate = (this.settings.licensePendingDeactivate || []).filter(
      (x) => !removed.has(`${x.installId}\n${x.code}`),
    );
    await this.saveData(this.settings);
  }

  /**
   * 旧停用名单的后台看守——**只作为备用方案**。
   * 在线授权服务可用时不调用；只有 reportLicenseCheck 确认在线接口不可达后才退回这里。
   */
  private watchRevoked(): void {
    const code = currentLicenseCode() || String(this.settings.licenseKey || '').trim();
    if (!code) return;
    void refreshRevoked(code, { force: true })
      .then((verdict) => {
        if (this.licenseClosed) return;
        if (verdict === 'hit') {
          noteRevoked();
          notice(t('notice.license.revoked', { id: getLicenseState().licenseId || '' }), 'error');
          this.notifyLicenseChanged();
        } else if (verdict === 'clear') {
          clearRevokedMark();
          this.notifyLicenseChanged();
        }
      })
      .catch(() => {
        /* 拉名单失败什么都不说：离线用户不该被打扰 */
      });
  }

  /**
   * 检查线上有没有新版本（2026-11-22；2026-12-30 改成提示条，不再弹遮罩窗）。
   * 默认自动查、24 小时最多一次；失败静默。查到有新版只是补插一条提示条，
   * 不写 notified——notified 只记用户点过「忽略这一版」的版本，所以这一版
   * 在用户忽略或升级前，每次开面板都在。
   * 延迟 4 秒再查：不跟首帧、停用名单抢网络和注意力。
   */
  private async checkUpdateInBackground(): Promise<void> {
    try {
      const state = readUpdateState();
      await new Promise<void>((done) => window.setTimeout(done, 4_000));
      const latest = await ensureLatestVersion();
      if (!latest) return;
      setLatestVersion(latest);
      const current = String(this.manifest?.version || '');
      const checkedAt = Date.now();
      if (!hasUpdate(current, latest)) {
        writeUpdateState({ checkedAt, notified: state.notified, latest });
        return;
      }
      if (!shouldNotify(readUpdateState(), latest)) return;
      uiManager?.refreshUpdateBar();
    } catch (e) {
      console.warn('[bz-review] update check failed:', e);
    }
  }
  /**
   * 把授权事实同步进 data.json（bz 探针读它）。
   *
   * 四样：封没封、什么时候封的、为什么是这个档位、上次激活栽在哪。
   * 逐字段比对后再写盘——这几样一天变不了几次，没必要每次启动都动文件。
   */
  private async syncLicenseFacts(): Promise<void> {
    const f = licenseFacts();
    const s = this.settings;
    /* 高水位也要一起比：只比四个授权事实时，绝大多数用户每次启动都「没变」，
       于是 data.json 里的 licenseSeenAt 永远停在激活那天——清掉 localStorage
       之后高水位就退回到很久以前，双写实际退化成单写。seenAt 每次启动都会
       前进，所以这一条会让启动时稳定落一次盘。 */
    const seen = clockSeenAt();
    if (
      s.licenseRevoked === f.revoked &&
      s.licenseRevokedAt === f.revokedAt &&
      s.licenseTierReason === f.tierReason &&
      s.licenseActivateFail === f.activateFail &&
      s.licenseActivateFailAt === f.activateFailAt &&
      s.licenseSeenAt === seen
    ) {
      return;
    }
    s.licenseRevoked = f.revoked;
    s.licenseRevokedAt = f.revokedAt;
    s.licenseTierReason = f.tierReason;
    s.licenseActivateFail = f.activateFail;
    s.licenseActivateFailAt = f.activateFailAt;
    await this.saveSettings();
  }

  licenseSummary(): string {
    return licenseSummaryOf();
  }
}
