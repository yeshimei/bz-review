// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));

const noticeFn = vi.fn();
vi.mock('../src/core/notice', () => ({ notice: (...a: unknown[]) => noticeFn(...a) }));
let dialogAnswer = 'ok';
const dialog = vi.fn(async () => dialogAnswer);
vi.mock('../src/core/flow-dialog', () => ({ openFlowDialog: (...a: unknown[]) => dialog(...a) }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (o: { content: HTMLElement }) => {
    const popup = document.createElement('div');
    popup.appendChild(o.content);
    document.body.appendChild(popup);
    return { popup, close: vi.fn(() => popup.remove()) };
  },
}));
const diskText = vi.fn(async () => '{"items":[]}');
vi.mock('../src/core/storage', () => ({
  diskReadText: (...a: unknown[]) => diskText(...a),
  jsonFileStore: () => ({ write: vi.fn(async () => undefined) }),
}));
vi.mock('../src/review/data', () => ({ getReviewFilePath: () => 'review.json', getReviewMetaPath: () => 'meta.json' }));
const snapshots = vi.fn(async () => ['review.20260101-000000.json']);
const readSnap = vi.fn(async () => '{"items":[{"id":"s"}]}');
const writeSnap = vi.fn(async () => undefined);
vi.mock('../src/review/snapshot-store', () => ({
  snapshotDir: () => 'snapshots',
  listSnapshots: (...a: unknown[]) => snapshots(...a),
  readSnapshot: (...a: unknown[]) => readSnap(...a),
  writeSnapshotNow: (...a: unknown[]) => writeSnap(...a),
}));
const backupFiles = vi.fn(async () => ['backup/review-backup-20260102-000000.json', 'backup/x.csv']);
vi.mock('../src/review/backup-io', () => ({
  listBackupFiles: (...a: unknown[]) => backupFiles(...a),
  exportBackupFile: vi.fn(async () => 'backup/new.json'),
}));
vi.mock('../src/review/store-format', () => ({
  parseReviewFile: (j: any) => (j && j.bad ? { broken: true, items: [] } : { broken: false, items: j?.items ?? [] }),
  serializeReviewItems: (i: unknown) => JSON.stringify({ items: i }),
  reviewMeta: () => ({ at: 1 }),
}));
vi.mock('../src/review/app', () => ({
  reviewApp: {
    ensure: vi.fn(),
    dataManager: { loadItems: async () => [{ id: 'a' }] },
    refreshPanel: vi.fn(),
  },
}));

import { openBackupHistoryDialog, restoreLatestWithConfirm } from '../src/review/backup-history-dialog';

const app = { vault: { adapter: { read: vi.fn(async () => '{"items":[{"id":"b"}]}'), remove: vi.fn(async () => undefined) } } } as never;
const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20));
  await Promise.resolve();
};
const findBtn = (text: string): HTMLElement | undefined =>
  Array.from(document.querySelectorAll<HTMLElement>('button')).find((b) => b.textContent === text);

beforeEach(() => {
  document.body.innerHTML = '';
  noticeFn.mockReset();
  dialog.mockClear();
  dialogAnswer = 'ok';
  snapshots.mockResolvedValue(['review.20260101-000000.json']);
  readSnap.mockResolvedValue('{"items":[{"id":"s"}]}');
  backupFiles.mockResolvedValue(['backup/review-backup-20260102-000000.json', 'backup/x.csv']);
  diskText.mockResolvedValue('{"items":[]}');
});

describe('备份历史弹窗', () => {
  it('列出自动快照与手动备份，忽略 CSV', async () => {
    await openBackupHistoryDialog(app);
    await flush();
    expect(document.body.textContent).toContain('手动备份');
    expect(document.querySelectorAll('.bzrv-backup-row').length).toBe(2);
    expect(findBtn('关闭')).toBeTruthy();
  });

  it('删除确认后移除一行', async () => {
    await openBackupHistoryDialog(app);
    await flush();
    const del = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-backup-row-actions button'))[0];
    del.click();
    await flush();
    expect((app as any).vault.adapter.remove).toHaveBeenCalled();
    expect(document.querySelectorAll('.bzrv-backup-row').length).toBe(1);
  });

  it('取消删除不动列表', async () => {
    dialogAnswer = 'cancel';
    await openBackupHistoryDialog(app);
    await flush();
    const del = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-backup-row-actions button'))[0];
    del.click();
    await flush();
    expect(document.querySelectorAll('.bzrv-backup-row').length).toBe(2);
  });

  it('回滚确认后写回数据并关窗', async () => {
    await openBackupHistoryDialog(app);
    await flush();
    const restore = Array.from(document.querySelectorAll<HTMLElement>('.bzrv-backup-row-actions button'))[1];
    restore.click();
    await flush();
    expect(writeSnap).toHaveBeenCalled();
    expect(noticeFn).toHaveBeenCalled();
  });

  it('立即备份与刷新动作', async () => {
    await openBackupHistoryDialog(app);
    await flush();
    findBtn('立即备份')!.click();
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    findBtn('刷新列表')!.click();
    await flush();
    expect(snapshots).toHaveBeenCalled();
  });

  it('空列表有提示', async () => {
    snapshots.mockResolvedValue([]);
    backupFiles.mockResolvedValue([]);
    await openBackupHistoryDialog(app);
    await flush();
    expect(document.body.textContent).toContain('没有');
  });
});

describe('回滚到最近一份', () => {
  it('没有恢复点时提示', async () => {
    snapshots.mockResolvedValue([]);
    backupFiles.mockResolvedValue([]);
    await restoreLatestWithConfirm(app);
    expect(noticeFn).toHaveBeenCalledWith(expect.any(String), 'warning');
  });

  it('确认后回滚最近一份', async () => {
    await restoreLatestWithConfirm(app);
    await flush();
    expect(noticeFn).toHaveBeenCalled();
    expect(writeSnap).toHaveBeenCalled();
  });
});