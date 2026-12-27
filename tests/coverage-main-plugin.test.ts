// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const reviewMock = vi.hoisted(() => {
  const ui = {
    openSettings: vi.fn(async () => undefined),
    focusCardKey: vi.fn(async () => undefined),
    mountInto: vi.fn(),
    mountEmbedActions: vi.fn(),
    showMain: vi.fn(async () => undefined),
    popup: document.createElement('div'),
    onRequestClose: null as null | (() => void),
    embeddedOnClose: null as null | (() => void),
    embeddedCleanup: null as null | (() => void),
    clearEmbed: vi.fn(),
    releaseView: vi.fn(),
    goHome: vi.fn(),
  };
  return {
    ui,
    ensureReview: vi.fn(),
    unloadReview: vi.fn(),
    openReviewPanel: vi.fn(async () => undefined),
    openReviewReport: vi.fn(async () => undefined),
    openReviewBooks: vi.fn(async () => undefined),
    openReviewCardManager: vi.fn(async () => undefined),
    openQuizPractice: vi.fn(),
    reviewAddCurrent: vi.fn(async () => undefined),
    reviewAddSelection: vi.fn(async () => undefined),
    reviewAddPath: vi.fn(async () => undefined),
    reviewRemoveCurrent: vi.fn(async () => undefined),
    reviewJumpOverdue: vi.fn(async () => undefined),
    reviewStart: vi.fn(async () => undefined),
    reviewMarkDialog: vi.fn(async () => undefined),
    reviewMarkRating: vi.fn(async () => undefined),
    openCardWizardForAdd: vi.fn(),
  };
});

const entMock = vi.hoisted(() => ({
  activateLicense: vi.fn(async () => ({ ok: true, message: 'ok' })),
  clearLicense: vi.fn(() => true),
  refreshLicense: vi.fn(async () => undefined),
  licenseFacts: vi.fn(() => ({ revoked: false, revokedAt: 0, tierReason: 'trial', activateFail: '', activateFailAt: 0 })),
  setLicenseFailHistory: vi.fn(),
  setLicenseFactsHook: vi.fn(),
  licenseSummary: vi.fn(() => '摘要'),
  setLatestVersion: vi.fn(),
  setPluginVersion: vi.fn(),
}));

const timeMock = vi.hoisted(() => ({
  clockSeenAt: vi.fn(() => 123),
  noteSeen: vi.fn(),
  seedClock: vi.fn(),
}));

const localeMock = vi.hoisted(() => ({ cb: null as null | (() => void), off: vi.fn() }));

vi.mock('../src/review', () => ({ ...reviewMock, uiManager: reviewMock.ui }));
vi.mock('../src/review/add-flow', () => ({ openAddToReviewFlow: vi.fn(async () => undefined) }));
vi.mock('../src/review/embedded-home', () => ({ bindStudyReviewTab: vi.fn(() => () => {}) }));
vi.mock('../src/review/panel-view', () => ({ ReviewPanelView: class { constructor(_leaf?: unknown) {} } }));
vi.mock('../src/review/app', () => ({ reviewApp: { hideOverdueNotice: vi.fn(), embeddedHost: null } }));
vi.mock('../src/review/reader-api', () => ({ getReviewPlanApi: vi.fn(() => null) }));
vi.mock('../src/data/entitlement', () => entMock);
vi.mock('../src/data/revoked', () => ({ refreshRevoked: vi.fn(async () => 'clear'), setRevokedBackend: vi.fn() }));
vi.mock('../src/data/remote-source', () => ({ probeSources: vi.fn(async () => undefined) }));
vi.mock('../src/review/ui/patrons', () => ({ refreshPatrons: vi.fn(async () => undefined) }));
vi.mock('../src/review/ui/bzr-data', () => ({ refreshBzrData: vi.fn(async () => undefined) }));
vi.mock('../src/data/plugin-update', () => ({
  ensureLatestVersion: vi.fn(async () => '1.2.0'),
  hasUpdate: vi.fn(() => true),
  readUpdateState: vi.fn(() => ({ notified: '' })),
  shouldNotify: vi.fn(() => true),
  writeUpdateState: vi.fn(),
}));
vi.mock('../src/core/update-note', () => ({ openUpdateNote: vi.fn() }));
vi.mock('../src/data/license-mirror', () => ({
  readLicenseMirror: vi.fn(() => 'MIRROR'),
  writeLicenseMirror: vi.fn(),
}));
vi.mock('../src/data/trusted-clock', () => timeMock);
vi.mock('../src/data/migrate', () => ({ importFromBzWithConfirm: vi.fn(async () => undefined) }));
vi.mock('../src/core/plugin-path', () => ({ setPluginRelDir: vi.fn(), isBzPluginEnabled: vi.fn(() => true) }));
vi.mock('../src/core/viewport', () => ({ bindMobileViewport: vi.fn(() => () => {}) }));
vi.mock('../src/settings-tab', () => ({ BzReviewSettingTab: class { constructor(_app?: unknown, _plugin?: unknown) {} } }));
vi.mock('../src/core/scope', () => ({ installScopeGuard: vi.fn(() => () => {}), markOwned: vi.fn() }));
vi.mock('../src/core/dev-auto-open', () => ({ devAutoOpen: vi.fn() }));
vi.mock('../src/i18n', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/i18n')>();
  return {
    ...mod,
    initLocale: vi.fn(),
    onLocaleChange: vi.fn((cb: () => void) => { localeMock.cb = cb; return localeMock.off; }),
  };
});

import ReviewPlugin from '../src/main';
import { DEFAULT_SETTINGS } from '../src/settings';
import { TFile, Plugin } from './helpers/obsidian-ui-mock';

function makeApp() {
  return {
    vault: {
      adapter: { exists: async () => false, read: async () => '', write: async () => undefined },
      getAbstractFileByPath: () => null,
      getMarkdownFiles: () => [],
      on: () => ({ unload: () => {} }),
    },
    workspace: {
      on: vi.fn(() => ({ unload: () => {} })),
      onLayoutReady: vi.fn((cb: () => void) => cb()),
      getLeavesOfType: vi.fn(() => [{ tabHeaderEl: null, detach: vi.fn() }]),
      updateOptions: vi.fn(),
      getActiveFile: vi.fn(() => null),
    },
    metadataCache: { on: () => ({ unload: () => {} }) },
  };
}

function makePlugin(app: ReturnType<typeof makeApp>) {
  const p = new ReviewPlugin(app as never, {} as never) as unknown as ReviewPlugin & {
    commands: Array<{ id: string; callback?: () => unknown; editorCallback?: () => unknown }>;
  };
  return p;
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  localeMock.cb = null;
});

describe('插件入口 · onload 注册与设置', () => {
  it('onload 注册命令/视图/菜单，并恢复授权与镜像', async () => {
    const app = makeApp();
    const p = makePlugin(app);
    p.saved = { language: 'zh' };
    await p.onload();
    expect(p.commands.length).toBeGreaterThan(20);
    expect(p.ribbonIcons.length).toBe(1);
    expect(p.settingTabs.length).toBe(1);
    expect(p.registeredViews.has('bzrv-review-panel')).toBe(true);
    expect(p.settings.language).toBe('zh');
    expect(entMock.setPluginVersion).toHaveBeenCalled();
    expect(entMock.refreshLicense).toHaveBeenCalled();
    expect((p as unknown as { saved: { licenseKey: string } }).saved.licenseKey).toBe('MIRROR');
    expect(app.workspace.on).toHaveBeenCalled();
  });

  it('onload 启动验码与界面注册并行：验码未返回时命令已注册，验完才挂 onLayoutReady', async () => {
    let release!: () => void;
    entMock.refreshLicense.mockImplementationOnce(() => new Promise((r) => { release = () => r(undefined); }));
    const app = makeApp();
    const p = makePlugin(app);
    p.saved = { language: 'zh' };
    const loading = p.onload();
    await new Promise((r) => setTimeout(r, 0));
    expect(entMock.refreshLicense).toHaveBeenCalled();
    expect(p.commands.length).toBeGreaterThan(20);
    expect(p.registeredViews.has('bzrv-review-panel')).toBe(true);
    expect(app.workspace.onLayoutReady).not.toHaveBeenCalled();
    release();
    await loading;
    expect(app.workspace.onLayoutReady).toHaveBeenCalled();
  });

  it('onload 首次无码、无数据时用默认设置', async () => {
    const app = makeApp();
    const p = makePlugin(app);
    await p.onload();
    expect(p.settings.language).toBe('auto');
    expect(p.settings.storagePath).toBe(DEFAULT_SETTINGS.storagePath);
  });

  it('saveSettings 写盘并更新高水位', async () => {
    const p = makePlugin(makeApp());
    p.settings = { ...DEFAULT_SETTINGS };
    await p.saveSettings();
    expect(timeMock.clockSeenAt).toHaveBeenCalled();
    expect((p as unknown as { saved: unknown }).saved).toBe(p.settings);
  });

  it('activateLicense 成功/失败与 clearLicense', async () => {
    const p = makePlugin(makeApp());
    p.settings = { ...DEFAULT_SETTINGS };
    const ok = await p.activateLicense(' CODE ');
    expect(ok.ok).toBe(true);
    expect(p.settings.licenseKey).toBe('CODE');
    entMock.activateLicense.mockResolvedValueOnce({ ok: false, message: 'bad' });
    expect((await p.activateLicense('x')).ok).toBe(false);
    entMock.clearLicense.mockReturnValueOnce(false);
    expect(await p.clearLicense()).toBe(false);
    expect(await p.clearLicense()).toBe(true);
    expect(p.settings.licenseKey).toBe('');
  });

  it('syncLicenseFacts 字段未变时不写盘，变化时写入', async () => {
    const p = makePlugin(makeApp());
    p.settings = {
      ...DEFAULT_SETTINGS,
      licenseRevoked: false, licenseRevokedAt: 0, licenseTierReason: 'trial',
      licenseActivateFail: '', licenseActivateFailAt: 0, licenseSeenAt: 123,
    };
    const save = vi.spyOn(p, 'saveSettings').mockResolvedValue(undefined);
    await (p as unknown as { syncLicenseFacts(): Promise<void> }).syncLicenseFacts();
    expect(save).not.toHaveBeenCalled();
    entMock.licenseFacts.mockReturnValueOnce({ revoked: true, revokedAt: 1, tierReason: 'basic', activateFail: 'x', activateFailAt: 2 });
    await (p as unknown as { syncLicenseFacts(): Promise<void> }).syncLicenseFacts();
    expect(save).toHaveBeenCalled();
  });

  it('同步页签标题与卸载清标签', async () => {
    const app = makeApp();
    const header = document.createElement('div');
    const title = document.createElement('span');
    title.className = 'workspace-tab-header-inner-title';
    header.appendChild(title);
    app.workspace.getLeavesOfType.mockReturnValue([{ tabHeaderEl: header, detach: vi.fn() }]);
    const p = makePlugin(app);
    p.settings = { ...DEFAULT_SETTINGS };
    localeMock.cb?.();
    await p.onload();
    localeMock.cb?.();
    expect(app.workspace.updateOptions).toHaveBeenCalled();
    p.onunload();
    expect(reviewMock.unloadReview).toHaveBeenCalled();
    expect(entMock.setLicenseFactsHook).toHaveBeenCalledWith(null);
  });

  it('reviewApi 各方法：门面缺失时降级，存在时转发', async () => {
    const app = makeApp();
    const p = makePlugin(app);
    p.settings = { ...DEFAULT_SETTINGS };
    const api = p.reviewApi;
    expect(await api.addCards([{ key: 'k', text: 't' } as never])).toEqual({ added: 0, exists: 0, notFound: 1 });
    expect(await api.hasNote('x')).toBe(false);
    expect(await api.statusOf(['x'])).toEqual([]);
    expect(await api.quota()).toEqual({ used: 0, limit: 0, remaining: 0, full: false });
    api.openCardFlow({ sources: [] } as never);
    expect(reviewMock.openCardWizardForAdd).toHaveBeenCalled();
    api.openReaderFlow({ bookId: 'b' });
    const mod = await import('../src/review/add-flow');
    expect(mod.openAddToReviewFlow).toHaveBeenCalled();
    expect(await api.defaultCardMethod()).toBeTypeOf('object');
    await api.setDefaultCardMethod('cloze');
    await api.setDefaultCardMethod('bogus');
    await api.focusCard('k');
    expect(reviewMock.openReviewPanel).toHaveBeenCalled();
    expect(await api.updateCard?.('k', {})).toBeUndefined();
  });

  it('embedInto 挂载、清理幂等；无 ui 时返回空函数', () => {
    const app = makeApp();
    const p = makePlugin(app);
    const host = document.createElement('div');
    const actions = document.createElement('div');
    const cleanup = p.reviewApi.embedInto(host, actions, () => {});
    expect(host.classList.contains('bzrv-panel-host')).toBe(true);
    cleanup();
    cleanup();
    reviewMock.ui.clearEmbed.mockImplementation(() => { throw new Error('should be idempotent'); });
    expect(() => cleanup()).not.toThrow();
  });

  it('checkUpdateInBackground 覆盖无新版本/无需提醒/异常', async () => {
    vi.useFakeTimers();
    const update = await import('../src/data/plugin-update');
    const p = makePlugin(makeApp());
    const run = (p as unknown as { checkUpdateInBackground(): Promise<void> }).checkUpdateInBackground();
    await vi.runAllTimersAsync();
    await run;
    expect(update.ensureLatestVersion).toHaveBeenCalled();

    vi.mocked(update.ensureLatestVersion).mockResolvedValueOnce(null);
    const run2 = (p as unknown as { checkUpdateInBackground(): Promise<void> }).checkUpdateInBackground();
    await vi.runAllTimersAsync();
    await run2;

    vi.mocked(update.ensureLatestVersion).mockResolvedValueOnce('1.3.0');
    vi.mocked(update.hasUpdate).mockReturnValueOnce(false);
    const run3 = (p as unknown as { checkUpdateInBackground(): Promise<void> }).checkUpdateInBackground();
    await vi.runAllTimersAsync();
    await run3;

    vi.mocked(update.shouldNotify).mockReturnValueOnce(false);
    const run4 = (p as unknown as { checkUpdateInBackground(): Promise<void> }).checkUpdateInBackground();
    await vi.runAllTimersAsync();
    await run4;

    vi.mocked(update.ensureLatestVersion).mockRejectedValueOnce(new Error('net'));
    const run5 = (p as unknown as { checkUpdateInBackground(): Promise<void> }).checkUpdateInBackground();
    await vi.runAllTimersAsync();
    await run5;
    vi.useRealTimers();
  });

  it('watchRevoked 覆盖无码/命中/异常', async () => {
    const revoked = await import('../src/data/revoked');
    const p = makePlugin(makeApp());
    p.settings = { ...DEFAULT_SETTINGS, licenseKey: '' };
    (p as unknown as { watchRevoked(): void }).watchRevoked();
    p.settings.licenseKey = 'K';
    (p as unknown as { watchRevoked(): void }).watchRevoked();
    await Promise.resolve();
    vi.mocked(revoked.refreshRevoked).mockResolvedValueOnce('hit');
    (p as unknown as { watchRevoked(): void }).watchRevoked();
    await Promise.resolve();
    vi.mocked(revoked.refreshRevoked).mockRejectedValueOnce(new Error('net'));
    (p as unknown as { watchRevoked(): void }).watchRevoked();
    await Promise.resolve();
    expect(revoked.refreshRevoked).toHaveBeenCalled();
  });
});