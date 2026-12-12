/**
 * 样式产物压缩的守卫测试。
 *
 * 压缩逻辑是「按字符走一遍」的，最怕两类事故：把字符串里的空格也折叠了
 * （content 里两格间距变成一个），或者把 calc() 运算符两侧的空格去掉
 * （`100% - 13px` 变成 `100%-13px`，整条声明失效）。这里把这两种钉住。
 */
import { describe, expect, it } from 'vitest';
import { minifyCss } from '../scripts/build-css.mjs';

describe('minifyCss', () => {
  it('去掉注释、把多行折成一行', () => {
    const out = minifyCss('/* 说明\n  多行 */\n[data-bzrv] .a {\n  color: red;\n}\n');
    expect(out).toBe('[data-bzrv] .a{color: red;}');
    expect(out).not.toContain('/*');
  });

  it('字符串里的连续空格原样保留', () => {
    const out = minifyCss('[data-bzrv] .a{content: "a   b";}');
    expect(out).toContain('content: "a   b"');
  });

  it('calc() 里运算符两侧的空格保留', () => {
    const out = minifyCss('[data-bzrv] .a{width: calc(100% - 13px);height: calc(2px + 3px);}');
    expect(out).toContain('calc(100% - 13px)');
    expect(out).toContain('calc(2px + 3px)');
  });

  it('逗号、花括号紧贴处的空格去掉，后代选择器的空格保留', () => {
    const out = minifyCss('[data-bzrv] .a .b > .c{grid-template-columns: repeat(3, 1fr);}');
    expect(out).toBe('[data-bzrv] .a .b>.c{grid-template-columns: repeat(3,1fr);}');
  });

  it('注释里的花括号不会被当成结构', () => {
    const out = minifyCss('/* 例子：.x { color: red } */\n[data-bzrv] .a{color: red;}');
    expect(out).toBe('[data-bzrv] .a{color: red;}');
  });

  it('转义引号不会提前结束字符串', () => {
    const out = minifyCss('[data-bzrv] .a{content: "\\"x  y\\"";}');
    expect(out).toContain('"\\"x  y\\""');
  });

  it('空输入返回空串，不抛错', () => {
    expect(minifyCss('')).toBe('');
    expect(minifyCss('   \n\t ')).toBe('');
  });
});
