import { describe, expect, it, vi } from 'vitest';
import { verifyLicense } from '../src/data/license';
import { signCode } from './helpers/sign';

/* 启动提速：公钥是写死的，导入一次就够。以前每验一次码都重新 importKey，
   慢机上这次 WebCrypto 跳转要白等。缓存后同一把公钥只导入一次。 */
describe('验签公钥缓存', () => {
  it('同一把公钥只导入一次，重复验签复用已导入的密钥', async () => {
    const code = signCode({ id: 'REV-2026-0099', name: '缓存', plan: 'lifetime' });
    const spy = vi.spyOn(crypto.subtle, 'importKey');
    const first = await verifyLicense(code);
    const second = await verifyLicense(code);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(spy.mock.calls.length).toBe(1);
    spy.mockRestore();
  });
});