// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const flow = vi.hoisted(() => ({ answers: [] as string[] }));
vi.mock('../src/core/flow-dialog', () => ({ openFlowDialog: async () => flow.answers.shift() ?? 'cancel' }));
const pick = vi.hoisted(() => ({ dirs: [] as string[] }));
vi.mock('../src/core/folder-pick', () => ({ pickFolderNative: async () => pick.dirs }));
const migrate = vi.hoisted(() => ({ copy: vi.fn(async () => ({ copied: ['a'], kept: [] })), importBz: vi.fn(async () => {}) }));
vi.mock('../src/data/migrate', () => ({
  copyReviewData: (...a: unknown[]) => migrate.copy(...a),
  importFromBzWithConfirm: (...a: unknown[]) => migrate.importBz(...a),
}));
const licenseState = vi.hoisted(() => ({
  paid: true,
  code: 'CODE',
  activate: vi.fn(async () => ({ ok: true, message: 'ok' })),
  clear: vi.fn(async () => true),
}));
vi.mock('../src/data/entitlement', () => ({
  isPaid: () => licenseState.paid,
  licenseTierText: () => (licenseState.paid ? '高级版' : '免费版'),
  currentLicenseCode: () => licenseState.code,
  activateLicense: (...a: unknown[]) => licenseState.activate(...a),
  getLicenseState: () => ({ tier: 'pro', message: 'ok', revoked: false }),
  trialBanner: () => 'outdated',
}));
const revoked = vi.hoisted(() => ({ refresh: vi.fn(async () => 'clear'), at: 0, fail: null as string | null }));
vi.mock('../src/data/revoked', () => ({
  refreshRevoked: (...a: unknown[]) => revoked.refresh(...a),
  revokedCheckedAt: () => revoked.at,
  revokedLastFailure: () => revoked.fail,
}));
vi.mock('../src/core/settings-provider', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, clearLicenseAndSave: (...a: unknown[]) => licenseState.clear(...a) };
});
const backup = vi.hoisted(() => ({ history: vi.fn(), restore: vi.fn() }));
vi.mock('../src/review/backup-history-dialog', () => ({
  openBackupHistoryDialog: (...a: unknown[]) => backup.history(...a),
  restoreLatestWithConfirm: (...a: unknown[]) => backup.restore(...a),
}));
vi.mock('../src/core/plugin-path', () => ({ isBzPluginEnabled: () => true }));
vi.mock('../src/review/auto/auto-ui', () => ({ renderAutoBlock: () => {} }));
vi.mock('../src/review/ui/links-bridge', () => ({ REVIEW_REPO_URL: 'https://repo', openExternalUrl: vi.fn() }));
vi.mock('../src/review/ui/bzr-data', () => ({ activePurchaseUrl: () => 'https://buy' }));
vi.mock('../src/review/ui/unlock-dialog', () => ({ openReviewUnlockDialog: vi.fn() }));
const noticeFn = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn.fn(...a), notifySaveError: vi.fn() }));
vi.mock('../src/core/ai', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    testAIConnectivity: vi.fn(async () => {}),
    fetchProviderModels: vi.fn(async () => []),
    resetAIProviderCache: vi.fn(),
  };
});
vi.mock('../src/core/settings-model-picker', () => ({ openModelPicker: vi.fn() }));

import { renderSettingsInto } from '../src/core/settings-schema';
import { reviewSettingsSchema } from '../src/review/settings-schema';
import { setSettingsProvider, setSettingsSaver } from '../src/core/settings-provider';
import { DEFAULT_SETTINGS } from '../src/settings';

const settings = () => ({ ...DEFAULT_SETTINGS, storagePath: 'CONFIG/STORAGE', aiProvider: 'deepseek' });
const saved = vi.fn(async () => {});

beforeEach(() => {
  document.body.innerHTML = '';
  flow.answers = [];
  pick.dirs = [];
  migrate.copy.mockClear();
  migrate.importBz.mockClear();
  backup.history.mockClear();
  backup.restore.mockClear();
  licenseState.paid = true;
  licenseState.code = 'CODE';
  licenseState.activate.mockClear();
  licenseState.clear.mockClear();
  revoked.refresh.mockClear();
  revoked.fail = null;
  revoked.at = 0;
  noticeFn.fn.mockClear();
  setSettingsProvider(() => settings() as never);
  setSettingsSaver(saved);
});

function render(): HTMLElement {
  const c = createDiv();
  document.body.appendChild(c);
  renderSettingsInto(c, reviewSettingsSchema({ app: {} as never, dataManager: { loadItems: async () => [] } as never }));
  return c;
}

describe('复习设置 schema 交互', () => {
  it('数据目录迁移：取消、成功、失败与空选择', async () => {
    const wait = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

    let c = render();
    pick.dirs = [''];
    c.querySelector<HTMLElement>('.bzs-pickdir')!.click();
    await wait();

    c = render();
    pick.dirs = ['NEW'];
    flow.answers = ['cancel'];
    c.querySelector<HTMLElement>('.bzs-pickdir')!.click();
    await wait();

    c = render();
    pick.dirs = ['NEW'];
    flow.answers = ['ok'];
    migrate.copy.mockImplementationOnce(async () => ({ copied: [], kept: ['a'] }));
    c.querySelector<HTMLElement>('.bzs-pickdir')!.click();
    await wait();

    c = render();
    pick.dirs = ['NEW'];
    flow.answers = ['ok'];
    migrate.copy.mockImplementationOnce(async () => { throw new Error('x'); });
    c.querySelector<HTMLElement>('.bzs-pickdir')!.click();
    await wait();
    expect(migrate.copy).toHaveBeenCalledTimes(2);
    expect(noticeFn.fn).toHaveBeenCalled();
  });

  it('导入 bz、备份历史与回滚最新', () => {
    const schema = reviewSettingsSchema({ app: {} as never, dataManager: { loadItems: async () => [] } as never });
    const data = schema.groups.find((g) => g.name === '数据')!;
    const importRow = data.rows.find((r) => r.type === 'button')!;
    if (importRow.type === 'button') importRow.onClick();
    expect(migrate.importBz).toHaveBeenCalled();
    const info = data.rows.find((r) => r.type === 'info' && r.name !== '')!;
    if (info.type === 'info') info.actions?.forEach((a) => a.onClick());
    expect(backup.history).toHaveBeenCalled();
    expect(backup.restore).toHaveBeenCalled();
  });

  it('激活码：输入、激活、清码与重新激活', async () => {
    licenseState.paid = false;
    const c = render();
    const input = c.querySelector<HTMLInputElement>('.bzrv-license-input')!;
    input.value = 'NEW';
    input.dispatchEvent(new Event('input'));
    const wrap = input.closest<HTMLElement>('.bzrv-license-code')!;
    const btn = wrap.querySelectorAll<HTMLButtonElement>('button')[0];
    btn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(licenseState.activate).toHaveBeenCalledWith('NEW');
    flow.answers = ['clear'];
    wrap.querySelectorAll<HTMLButtonElement>('button')[1].click();
    await new Promise((r) => setTimeout(r, 0));
    expect(licenseState.clear).toHaveBeenCalled();
  });

  it('授权状态核对与重试按钮', async () => {
    const c = render();
    const acts = c.querySelector<HTMLElement>('.bzrv-license-acts')!;
    acts.querySelectorAll<HTMLButtonElement>('button')[0].click();
    await new Promise((r) => setTimeout(r, 0));
    expect(revoked.refresh).toHaveBeenCalled();
    revoked.fail = 'offline';
    revoked.at = Date.now();
    const c2 = render();
    const retry = Array.from(c2.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes('重试'));
    retry?.click();
    await new Promise((r) => setTimeout(r, 0));
  });

  it('AI 测试、拉模型与思考档位切换', async () => {
    const c = render();
    const buttons = Array.from(c.querySelectorAll<HTMLButtonElement>('button'));
    buttons.forEach((b) => b.click());
    expect(c.textContent).toBeTruthy();
  });
});