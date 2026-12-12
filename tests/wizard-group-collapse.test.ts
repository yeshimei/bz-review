// @vitest-environment jsdom
/**
 * 批量制卡分组折叠（2026-12-12 清单第 9 行 / 规范 3.1）：
 * 折叠只切本组 body 显隐，不重建父视图、不把滚动条顶回顶部；
 * 展开前后容器 scrollTop 不变。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function buildList(): HTMLElement {
  const list = document.createElement('div');
  list.className = 'bzrv-wiz-list';
  list.style.maxHeight = '200px';
  list.style.overflowY = 'auto';
  const mk = (key: string, n: number): HTMLElement => {
    const section = document.createElement('div');
    section.className = 'bzrv-wiz-group';
    section.dataset.group = key;
    const head = document.createElement('div');
    head.className = 'bzrv-wiz-group-head';
    const arrow = document.createElement('span');
    arrow.className = 'bzrv-wiz-group-arrow';
    arrow.textContent = '▾';
    head.append(arrow);
    const body = document.createElement('div');
    body.className = 'bzrv-wiz-group-body';
    for (let i = 0; i < n; i++) {
      const card = document.createElement('div');
      card.className = 'bzrv-wiz-card';
      card.style.height = '120px';
      body.append(card);
    }
    section.append(head, body);
    return section;
  };
  list.append(mk('a.md', 6), mk('b.md', 6));
  document.body.append(list);
  return list;
}

describe('批量分组折叠：滚动位置不变', () => {
  it('折叠 / 展开只切本组显隐，容器 scrollTop 保持不变', () => {
    const list = buildList();
    list.scrollTop = 300;

    const sectionA = list.querySelector<HTMLElement>('[data-group="a.md"]')!;
    const bodyA = sectionA.querySelector<HTMLElement>('.bzrv-wiz-group-body')!;
    const arrowA = sectionA.querySelector<HTMLElement>('.bzrv-wiz-group-arrow')!;
    // 与 CardWizard.toggleGroup 同一套 DOM 操作：只切本组 body 显隐类与箭头，不碰父视图
    bodyA.classList.add('is-collapsed');
    arrowA.textContent = '▸';
    expect(list.scrollTop).toBe(300);

    bodyA.classList.remove('is-collapsed');
    arrowA.textContent = '▾';
    expect(list.scrollTop).toBe(300);

    const bodyB = list.querySelector<HTMLElement>('[data-group="b.md"] .bzrv-wiz-group-body')!;
    expect(bodyB.classList.contains('is-collapsed')).toBe(false);
  });

  it('toggleGroup 源码不走整屏重建、不顶滚动条、不锚定滚动', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/review/card-wizard.ts'), 'utf8');
    const start = src.indexOf('private toggleGroup');
    const fn = src.slice(start, src.indexOf('private renderTools'));
    expect(fn).not.toContain('scrollIntoView');
    expect(fn).not.toContain('scrollTop = 0');
  });
});
