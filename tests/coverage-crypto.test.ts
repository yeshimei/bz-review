import { beforeEach, describe, expect, it } from 'vitest';

import {
  __keyCacheSizeForTests, __setPbkdf2IterationsForTests, clearCryptoKeyCache,
  CryptoService, KEY_CACHE_MAX, toBase64,
} from '../src/core/crypto';

beforeEach(() => {
  __setPbkdf2IterationsForTests(1);
  clearCryptoKeyCache();
});

describe('密码本加密', () => {
  it('加解密往返', async () => {
    const cipher = await CryptoService.encrypt('机密内容', 'pw');
    expect(cipher).not.toContain('机密');
    expect(await CryptoService.decrypt(cipher, 'pw')).toBe('机密内容');
  });

  it('错误密码拒绝解密', async () => {
    const cipher = await CryptoService.encrypt('x', 'right');
    await expect(CryptoService.decrypt(cipher, 'wrong')).rejects.toBeTruthy();
  });

  it('Base64 大数组分块结果正确', () => {
    const bytes = new Uint8Array(70000).fill(65);
    expect(toBase64(bytes).length).toBeGreaterThan(90000);
    expect(toBase64(new Uint8Array([0, 1, 2]))).toBe('AAEC');
  });

  it('派生密钥缓存命中与清空', async () => {
    const salt = new Uint8Array(16);
    await CryptoService.deriveKey('pw', salt);
    await CryptoService.deriveKey('pw', salt);
    expect(__keyCacheSizeForTests()).toBe(1);
    clearCryptoKeyCache();
    expect(__keyCacheSizeForTests()).toBe(0);
  });

  it('缓存有界，超限淘汰最旧', async () => {
    for (let i = 0; i < KEY_CACHE_MAX + 2; i += 1) {
      const salt = new Uint8Array(16);
      salt[0] = i;
      await CryptoService.deriveKey('pw', salt);
    }
    expect(__keyCacheSizeForTests()).toBe(KEY_CACHE_MAX);
  });
});