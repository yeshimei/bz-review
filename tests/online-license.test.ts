/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const requestUrlMock = vi.hoisted(() => vi.fn())
vi.mock('obsidian', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, requestUrl: requestUrlMock, apiVersion: '1.8.7' }
})

import {
  _resetLicenseConfigForTests,
  _setLicenseConfigHttpForTests,
  currentLicenseApiBase,
  parseLicenseConfig,
  refreshLicenseApiConfig,
} from '../src/data/license-config'
import {
  activateOnline,
  backfillOnline,
  checkOnline,
  licenseApiMeta,
  type LicenseApiMeta,
} from '../src/data/license-api'

describe('在线授权配置与请求 meta', () => {
  beforeEach(() => _resetLicenseConfigForTests())
  afterEach(() => _resetLicenseConfigForTests())

  it('parseLicenseConfig 只收 https 并去掉末尾斜杠', () => {
    expect(parseLicenseConfig('{"apiBase":"https://lic.example.com/api/"}')).toBe(
      'https://lic.example.com/api',
    )
    expect(parseLicenseConfig('{"apiBase":"http://lic.example.com"}')).toBe('')
    expect(parseLicenseConfig('not json')).toBe('')
  })

  it('refreshLicenseApiConfig 拉到合法配置后切换生效地址', async () => {
    _setLicenseConfigHttpForTests(async () => '{"apiBase":"https://lic.example.com/lic"}')
    const res = await refreshLicenseApiConfig({ gapMs: 0, timeoutMs: 1000, budgetMs: 2000 })
    expect(res).toEqual({ ok: true, apiBase: 'https://lic.example.com/lic' })
    expect(currentLicenseApiBase()).toBe('https://lic.example.com/lic')
  })

  it('请求 meta 带上 plugin=review', () => {
    expect(licenseApiMeta('install-1', '1.0.0', 'vault-1', '测试库').plugin).toBe('review')
  })
})
describe('在线授权接口：激活 / 补录 / 停用 / 公告分支', () => {
  const meta: LicenseApiMeta = {
    installId: 'install-1',
    plugin: 'review',
    platform: 'desktop',
    os: 'windows',
    pluginVersion: '1.0.0',
    obsidianVersion: '1.8.7',
    locale: 'zh-CN',
    tz: 'Asia/Shanghai',
  }

  beforeEach(() => {
    requestUrlMock.mockReset()
    _resetLicenseConfigForTests()
  })
  afterEach(() => _resetLicenseConfigForTests())

  it('activate 发送插件 meta 并解析策略与公告字段', async () => {
    requestUrlMock.mockResolvedValue({
      status: 200,
      json: {
        ok: true,
        status: 'active',
        codeId: 'BZP-2026-0001',
        policy: { requireOnlineActivation: false, offlineGraceDays: -1, minPluginVersion: '1.0.0' },
        notices: [
          {
            id: 'n1',
            severity: 'warning',
            title: '升级提示',
            body: '请升级',
            actionLabel: '加入群',
            actionUrl: 'qq-group:123456',
            dismissible: false,
            once: false,
            priority: 5,
          },
          { id: '', title: '无 id 丢弃' },
        ],
      },
    })
    const res = await activateOnline('BZP2.abc.def', meta)
    expect(requestUrlMock).toHaveBeenCalledTimes(1)
    const req = requestUrlMock.mock.calls[0][0]
    expect(req.url).toContain('/v1/activate')
    expect(JSON.parse(req.body)).toMatchObject({ code: 'BZP2.abc.def', plugin: 'review' })
    expect(res.ok).toBe(true)
    expect(res.policy).toMatchObject({
      requireOnlineActivation: false,
      offlineGraceDays: -1,
      enforceRevocation: true,
      announcementsEnabled: true,
      backfillEnabled: true,
      checkIntervalHours: 6,
      minPluginVersion: '1.0.0',
    })
    expect(res.notices).toEqual([
      {
        id: 'n1',
        severity: 'warning',
        title: '升级提示',
        body: '请升级',
        actionLabel: '加入群',
        actionUrl: 'qq-group:123456',
        dismissible: false,
        once: false,
        priority: 5,
      },
    ])
  })

  it('backfill 使用 /v1/backfill 并保留服务端错误码', async () => {
    requestUrlMock.mockResolvedValue({
      status: 200,
      json: { ok: false, error: 'code_not_found' },
    })
    const res = await backfillOnline('BZP2.abc.def', meta)
    expect(requestUrlMock.mock.calls[0][0].url).toContain('/v1/backfill')
    expect(res.ok).toBe(false)
    expect(res.error).toBe('code_not_found')
  })

  it('check 被停用时返回 revoked 与单条公告', async () => {
    requestUrlMock.mockResolvedValue({
      status: 403,
      json: {
        ok: false,
        error: 'revoked',
        status: 'revoked',
        revoked: true,
        serverTime: '2026-12-28T00:00:00Z',
        notice: {
          id: 'ban-1',
          severity: 'error',
          title: '已停用',
          body: '此授权码已停用',
          dismissible: false,
        },
      },
    })
    const res = await checkOnline('BZP2.abc.def', meta)
    expect(res.ok).toBe(false)
    expect(res.revoked).toBe(true)
    expect(res.error).toBe('revoked')
    expect(res.serverTime).toBe('2026-12-28T00:00:00Z')
    expect(res.notice).toMatchObject({
      id: 'ban-1',
      severity: 'error',
      title: '已停用',
      dismissible: false,
    })
  })

  it('网络失败折算为 offline，不抛异常', async () => {
    requestUrlMock.mockRejectedValue(new Error('network down'))
    const res = await checkOnline('BZP2.abc.def', meta)
    expect(res).toEqual({ ok: false, error: 'offline' })
  })
})