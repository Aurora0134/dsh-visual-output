import test from 'node:test';
import assert from 'node:assert/strict';
import {
  looksLikeChart,
  relaxJson,
  parseDshUiChart,
  niceTicks,
  chartValueAxis,
  formatChartNumber,
  withUnit,
  clipLabel,
  chartLayout,
} from '../src/chart.js';

const CHART = {
  type: 'chart',
  kind: 'bar',
  title: '请求耗时',
  unit: 'ms',
  categories: ['周一', '周二', '周三'],
  series: [{ name: '中位数', values: [120, 95, 110] }],
};

const code = (json) => JSON.stringify(json);

test('parses a valid chart with all fields', () => {
  const parsed = parseDshUiChart(code(CHART));
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.chart.kind, 'bar');
  assert.equal(parsed.chart.categories.length, 3);
  assert.deepEqual(parsed.chart.series[0].values, [120, 95, 110]);
});

test('kind aliases map onto the four kinds', () => {
  const cases = [['column', 'bar'], ['barh', 'hbar'], ['area', 'line'], ['pie', 'donut']];
  for (const [word, kind] of cases) {
    const parsed = parseDshUiChart(code({ ...CHART, kind: word, series: [{ name: 's', values: [1, 2, 3] }] }));
    assert.equal(parsed.status, 'ok', word);
    assert.equal(parsed.chart.kind, kind, word);
  }
});

test('a missing kind defaults to bar', () => {
  const { kind, ...rest } = CHART;
  const parsed = parseDshUiChart(code(rest));
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.chart.kind, 'bar');
});

test('an unknown kind hands the fence back', () => {
  assert.equal(parseDshUiChart(code({ ...CHART, kind: 'radar' })).status, 'pass');
});

test('a fence without the chart marker hands the fence back', () => {
  assert.equal(parseDshUiChart(code({ type: 'stat', label: 'x' })).status, 'pass');
  assert.equal(parseDshUiChart('{"items":[]}').status, 'pass');
  assert.equal(parseDshUiChart('not json at all').status, 'pass');
  assert.equal(parseDshUiChart('').status, 'pass');
});

test('json that parses to a non-chart hands the fence back', () => {
  const genui = code({ title: 't', items: [{ type: 'stat', label: 'a', value: '1' }] });
  assert.equal(parseDshUiChart(genui + ' ').status, 'pass');
});

test('looksLikeChart matches the marker anywhere', () => {
  assert.equal(looksLikeChart('{"type" : "chart"}'), true);
  assert.equal(looksLikeChart('{"type":"stat"}'), false);
  assert.equal(looksLikeChart(null), false);
});

test('comments and trailing commas are repaired without touching strings', () => {
  const repaired = relaxJson('{// note\n"a": 1,/* block */"b": [1,2,],}');
  assert.deepEqual(JSON.parse(repaired), { a: 1, b: [1, 2] });
  assert.equal(relaxJson('{"a":"//x,]"}'), '{"a":"//x,]"}');
  assert.equal(relaxJson('{"a":1}'), '{"a":1}');
});

test('parse repairs trailing commas and comments', () => {
  const text = '{\n  // 一行注释\n  "type": "chart",\n  "categories": ["a", "b"],\n  "series": [{ "name": "s", "values": [1, 2,] }],\n}';
  const parsed = parseDshUiChart(text);
  assert.equal(parsed.status, 'ok');
  assert.deepEqual(parsed.chart.series[0].values, [1, 2]);
});

test('a streaming partial chart is incomplete', () => {
  const partial = '{"type":"chart","kind":"line","series":[{"nam';
  assert.equal(parseDshUiChart(partial, { streaming: true }).status, 'incomplete');
  assert.equal(parseDshUiChart(partial, { streaming: false }).status, 'pass');
});

test('a streaming settled chart renders immediately', () => {
  assert.equal(parseDshUiChart(code(CHART), { streaming: true }).status, 'ok');
});

test('size and count limits hand the fence back', () => {
  const oversized = code({ ...CHART, note: 'x'.repeat(17 * 1024) });
  assert.equal(parseDshUiChart(oversized).status, 'pass');
  const sevenSeries = { ...CHART, series: Array.from({ length: 7 }, () => ({ values: [1, 2, 3] })) };
  assert.equal(parseDshUiChart(code(sevenSeries)).status, 'pass');
  const manyCategories = {
    ...CHART,
    categories: Array.from({ length: 61 }, (_, i) => String(i)),
    series: [{ values: Array(61).fill(1) }],
  };
  assert.equal(parseDshUiChart(code(manyCategories)).status, 'pass');
});

test('values must align with categories', () => {
  const mismatch = { ...CHART, series: [{ name: 's', values: [1, 2] }] };
  assert.equal(parseDshUiChart(code(mismatch)).status, 'pass');
});

test('non-numeric values hand the fence back', () => {
  const text = code(CHART).replace('120', '"120"');
  assert.equal(parseDshUiChart(text).status, 'pass');
});

test('null points are allowed except in a donut', () => {
  const line = parseDshUiChart(code({ ...CHART, kind: 'line', series: [{ name: 's', values: [1, null, 3] }] }));
  assert.equal(line.status, 'ok');
  const nullDonut = parseDshUiChart(code({ ...CHART, kind: 'donut', series: [{ name: 's', values: [1, null, 3] }] }));
  assert.equal(nullDonut.status, 'pass');
});

test('a donut takes one non-negative series with a positive sum', () => {
  const negative = parseDshUiChart(code({ ...CHART, kind: 'donut', series: [{ name: 's', values: [1, -1, 3] }] }));
  assert.equal(negative.status, 'pass');
  const zeroSum = parseDshUiChart(code({ ...CHART, kind: 'donut', series: [{ name: 's', values: [0, 0, 0] }] }));
  assert.equal(zeroSum.status, 'pass');
  const twoSeries = parseDshUiChart(code({
    ...CHART,
    kind: 'donut',
    series: [{ name: 'a', values: [1, 1, 1] }, { name: 'b', values: [2, 2, 2] }],
  }));
  assert.equal(twoSeries.status, 'pass');
});

test('niceTicks produces tidy steps', () => {
  assert.deepEqual(niceTicks(0, 100), [0, 25, 50, 75, 100]);
  assert.deepEqual(niceTicks(0, 1), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(niceTicks(5, 5), [0, 2, 4, 6]);
  assert.deepEqual(niceTicks(3, 3), [0, 1, 2, 3]);
  assert.deepEqual(niceTicks(-2, -2), [-2, -1.5, -1, -0.5, 0]);
});

test('the value axis includes zero for bars and pads for lines', () => {
  assert.deepEqual(chartValueAxis([10, 20], true), [0, 5, 10, 15, 20]);
  assert.deepEqual(chartValueAxis([10, 20], false), [5, 10, 15, 20, 25]);
});

test('number, unit, and label formatting', () => {
  assert.equal(formatChartNumber(120), '120');
  assert.equal(formatChartNumber(0.125), '0.13');
  assert.equal(formatChartNumber(12345.678), '12345.68');
  assert.equal(withUnit(38, '%'), '38%');
  assert.equal(withUnit(120, 'ms'), '120 ms');
  assert.equal(withUnit(null, 'ms'), '—');
  assert.equal(withUnit(5, undefined), '5');
  assert.equal(clipLabel('ABCDEFGHIJK', 8), 'ABCDEFG…');
  assert.equal(clipLabel('short', 8), 'short');
});

test('layout: bar geometry scales heights with values', () => {
  const layout = chartLayout(CHART);
  assert.equal(layout.kind, 'bar');
  assert.equal(layout.bars.length, 3);
  assert.equal(layout.hotspots.length, 3);
  assert.equal(layout.labels.every((label) => label.show), true);
  assert.equal(layout.bars[2].height > layout.bars[1].height, true);
  assert.equal(layout.bars[0].height > layout.bars[1].height, true);
  assert.notEqual(layout.zeroY, null);
});

test('layout: a null point splits a line into segments', () => {
  const chart = { kind: 'line', categories: ['a', 'b', 'c'], series: [{ name: 's', values: [1, null, 3] }] };
  const layout = chartLayout(chart);
  assert.equal(layout.lines.length, 1);
  assert.equal(layout.lines[0].segments.length, 2);
  assert.equal(layout.lines[0].dots.length, 2);
});

test('layout: hbar rows and hotspots', () => {
  const chart = { kind: 'hbar', categories: ['a', 'b'], series: [{ name: 's', values: [10, 20] }] };
  const layout = chartLayout(chart);
  assert.equal(layout.rows.length, 2);
  assert.equal(layout.single, true);
  assert.equal(layout.hotspots.length, 2);
  assert.equal(layout.rows[1].bars[0].width > layout.rows[0].bars[0].width, true);
});

test('layout: a donut full ring and shares', () => {
  const single = chartLayout({ kind: 'donut', categories: ['a'], series: [{ name: 's', values: [1] }] });
  assert.notEqual(single.slices[0].path, null);
  assert.equal(single.slices[0].percent, 100);
  const shares = chartLayout({ kind: 'donut', categories: ['a', 'b', 'c'], series: [{ name: 's', values: [1, 3, 2] }] });
  assert.equal(Math.round(shares.slices[1].percent), 50);
  assert.equal(shares.slices.every((slice) => slice.path !== null), true);
});

test('a zero donut slice draws no path', () => {
  const layout = chartLayout({ kind: 'donut', categories: ['a', 'b'], series: [{ name: 's', values: [0, 2] }] });
  assert.equal(layout.slices[0].path, null);
  assert.notEqual(layout.slices[1].path, null);
});
