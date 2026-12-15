// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  buildReplaySeries,
  buildReplaySeriesFromItems,
  clipWToBounds,
  fitFSRSParams,
  fitFromItems,
  mergeFittedW,
  numericGradient,
  replayLogLikelihood,
  type ReplaySeries,
} from '../src/review/fit';

const day = 86400000;
const hist = (n: number, rating = 'good', stability = 1) => ({
  timestamp: new Date(Date.now() - (n + 1) * day).toISOString(),
  stage: 1,
  rating,
  stability,
});

const series: ReplaySeries[] = [
  { initRating: 2, pairs: [{ t: 1, rating: 2 }, { t: 3, rating: 1 }, { t: 7, rating: 3 }] },
  { initRating: 0, pairs: [{ t: 2, rating: 0 }, { t: 5, rating: 2 }] },
];

describe('FSRS 拟合', () => {
  it('clipWToBounds 处理非数、上下界与单调约束', () => {
    const w = Array.from({ length: 34 }, (_, i) => i + 1);
    w[0] = Number.NaN;
    w[1] = -5;
    w[2] = 0;
    w[3] = -1;
    w[26] = -1;
    const out = clipWToBounds(w);
    expect(out[0]).toBeGreaterThan(0);
    expect(out.length).toBe(34);
    for (let i = 1; i <= 3; i++) expect(out[i]).toBeGreaterThanOrEqual(out[i - 1]);
    expect(out[26]).toBeGreaterThanOrEqual(out[25]);
  });

  it('buildReplaySeries 过滤坏数据、缺稳定性、零间隔与未知评级', () => {
    expect(buildReplaySeries([])).toBeNull();
    expect(buildReplaySeries([hist(0)])).toBeNull();
    expect(buildReplaySeries([hist(0), { ...hist(0), stability: undefined }])).toBeNull();
    const good = buildReplaySeries([hist(3), hist(2), hist(1)]);
    expect(good?.pairs.length).toBe(2);
    const noPairs = buildReplaySeries([
      hist(2),
      { ...hist(1), timestamp: new Date(Date.now() - 3 * day).toISOString() },
    ]);
    expect(noPairs).toBeNull();
    const unknownInit = buildReplaySeries([hist(2, 'bogus'), hist(1)]);
    expect(unknownInit).toBeNull();
    const unknownNext = buildReplaySeries([hist(2), hist(1, 'bogus')]);
    expect(unknownNext).toBeNull();
  });

  it('buildReplaySeriesFromItems 只收有效序列', () => {
    expect(buildReplaySeriesFromItems([{}, { reviewHistory: [hist(2), hist(1)] }]).length).toBe(1);
    expect(buildReplaySeriesFromItems([{ reviewHistory: [hist(2)] }]).length).toBe(0);
  });

  it('replayLogLikelihood 与 numericGradient 输出有限值', () => {
    const base = Array.from({ length: 34 }, () => 1.5);
    const ll = replayLogLikelihood(base, series);
    expect(Number.isFinite(ll)).toBe(true);
    const grad = numericGradient(base, series, 3);
    expect(grad.length).toBe(34);
    expect(grad.slice(0, 3).every((x) => Number.isFinite(x))).toBe(true);
    expect(grad.slice(3).every((x) => x === 0)).toBe(true);
  });

  it('fitFSRSParams 支持短迭代/时间上限/全参数', async () => {
    const fast = await fitFSRSParams(series, { iterations: 2, maxMs: 10, full: true });
    expect(fast.w.length).toBe(34);
    expect(fast.iterations).toBeGreaterThan(0);
    expect(fast.full).toBe(true);

    const min = await fitFSRSParams(series, { iterations: 1, lr: 0.01, maxMs: 0, stallRounds: 1 });
    expect(min.w.length).toBe(34);
    expect(min.full).toBe(false);

    const fromItems = await fitFromItems([{ reviewHistory: [hist(4), hist(3), hist(2), hist(1)] }]);
    expect(fromItems).toBeNull();
    const many = Array.from({ length: 40 }, () => ({ reviewHistory: [hist(4), hist(3), hist(2), hist(1)] }));
    const fromValid = await fitFromItems(many, { full: false });
    expect(fromValid).not.toBeNull();
  });

  it('mergeFittedW 覆盖短数组与过短拟合', () => {
    const merged = mergeFittedW([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(merged.length).toBeGreaterThanOrEqual(34);
    expect(merged[0]).toBe(1);
    expect(mergeFittedW([1, 2]).length).toBeGreaterThanOrEqual(34);
  });
});