// @ts-nocheck
// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-ui-mock'));
vi.mock('../src/core/plugin-market', () => ({ openPluginMarket: vi.fn() }));
vi.mock('../src/review/ui/links-bridge', () => ({
  openExternalUrl: vi.fn(),
  REVIEW_REPO_URL: 'https://github.com/yeshimei/bz-review',
}));

import {
  dismissUpdate,
  liveUpdateBanner,
  mountUpdateBar,
  shouldShowUpdateBanner,
  UPDATE_RELEASES_URL,
} from '../src/review/update-banner';
import { readUpdateState, writeUpdateState, EMPTY_UPDATE_STATE } from '../src/data/plugin-update';
import { setPluginVersion } from '../src/data/entitlement';
import { openPluginMarket } from '../src/core/plugin-market';
import { openExternalUrl } from '../src/review/ui/links-bridge';

function makeView(withHead = true): { container: HTMLElement; host: HTMLElement } {
  const container = document.createElement('div');
  const view = document.createElement('div');
  view.className = 'bzrv-q-view';
  if (withHead) {
    const head = document.createElement('div');
    head.className = 'bzrv-panel-head';
    view.appendChild(head);
  }
  const body = document.createElement('div');
  body.className = 'bzrv-q-body';
  view.appendChild(body);
  container.appendChild(view);
  return { container, host: view };
}

beforeEach(() => {
  document.body.innerHTML = '';
  window.localStorage.clear();
  setPluginVersion('1.3.0');
  vi.mocked(openPluginMarket).mockClear();
  vi.mocked(openExternalUrl).mockClear();
});

describe('更新提示条判定', () => {
  it('线上更新且没忽略过才提示', () => {
    expect(shouldShowUpdateBanner('1.3.0', { checkedAt: 1, notified: '', latest: '1.4.0' })).toBe(true);
    expect(shouldShowUpdateBanner('1.4.0', { checkedAt: 1, notified: '', latest: '1.4.0' })).toBe(false);
    expect(shouldShowUpdateBanner('1.3.0', { checkedAt: 1, notified: '1.4.0', latest: '1.4.0' })).toBe(false);
    expect(shouldShowUpdateBanner('1.3.0', { checkedAt: 1, notified: '', latest: '' })).toBe(false);
  });

  it('liveUpdateBanner 读本地状态；忽略后不再返回', () => {
    writeUpdateState({ checkedAt: 1, notified: '', latest: '1.4.0' });
    expect(liveUpdateBanner()).toEqual({ latest: '1.4.0' });
    dismissUpdate('1.4.0');
    expect(liveUpdateBanner()).toBeNull();
    expect(readUpdateState()).toEqual({ checkedAt: 1, notified: '1.4.0', latest: '1.4.0' });
  });

  it('忽略空版本号不写状态', () => {
    writeUpdateState({ ...EMPTY_UPDATE_STATE, checkedAt: 5, latest: '1.4.0' });
    dismissUpdate('');
    expect(readUpdateState().notified).toBe('');
  });
});

describe('mountUpdateBar', () => {
  it('没有更新不建节点', () => {
    const { container } = makeView();
    expect(mountUpdateBar(container, undefined)).toBe(false);
    expect(container.querySelector('.bzrv-updbar')).toBeNull();
  });

  it('插在头行下面，三个按钮各走各的出口；重复挂不叠条', () => {
    writeUpdateState({ checkedAt: 1, notified: '', latest: '1.4.0' });
    const { container, host } = makeView();
    expect(mountUpdateBar(container, undefined)).toBe(true);
    expect(mountUpdateBar(container, undefined)).toBe(false);
    const bar = host.querySelector('.bzrv-updbar') as HTMLElement;
    expect(bar).toBeTruthy();
    expect(host.children[0].className).toBe('bzrv-panel-head');
    expect(host.children[1]).toBe(bar);
    expect(bar.textContent).toContain('有新版本 v1.4.0');
    expect(bar.textContent).toContain('当前 v1.3.0');

    const btns = bar.querySelectorAll('button');
    expect(btns).toHaveLength(3);
    (btns[0] as HTMLElement).click();
    (btns[1] as HTMLElement).click();
    expect(openPluginMarket).toHaveBeenCalledWith(undefined, 'bz Review');
    expect(openExternalUrl).toHaveBeenCalledWith(UPDATE_RELEASES_URL);

    (btns[2] as HTMLElement).click();
    expect(bar.isConnected).toBe(false);
    expect(readUpdateState().notified).toBe('1.4.0');
    expect(liveUpdateBanner()).toBeNull();
  });

  it('没有头行时插在视图最上面', () => {
    writeUpdateState({ checkedAt: 1, notified: '', latest: '1.4.0' });
    const { container, host } = makeView(false);
    expect(mountUpdateBar(container, undefined)).toBe(true);
    expect(host.children[0].className).toBe('bzrv-updbar');
  });
});