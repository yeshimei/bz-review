/**
 * 仓库卫生（review 第 7、8 条，2026-12-24）：
 * - package.json 版本必须与 manifest.json / versions.json 的最新版本一致；
 * - 仓库根目录不留 `_probe*.mjs` 这类临时探针脚本（0 字节、被本地 exclude 挡住 git status 的那种）。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

describe('仓库卫生', () => {
  it('package.json 版本与 manifest.json / versions.json 一致', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
    const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as { version: string };
    const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8')) as Record<string, string>;
    expect(pkg.version).toBe(manifest.version);
    expect(versions[manifest.version]).toBeTruthy();
    expect(Object.keys(versions).at(-1)).toBe(manifest.version);
  });

  it('仓库根目录没有遗留 _probe*.mjs 探针脚本', () => {
    const probes = readdirSync(root).filter((n) => /^_probe.*\.mjs$/i.test(n));
    expect(probes).toEqual([]);
  });

  it('manifest 声明版本与 versions.json 最新键一致（防只改一处）', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as { version: string };
    const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(versions).includes(manifest.version)).toBe(true);
    expect(existsSync(join(root, 'main.js'))).toBe(true);
  });
});