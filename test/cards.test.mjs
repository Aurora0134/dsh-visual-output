import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_LIMITS,
  looksLikeCard,
  parseDshUiCards,
  formatMetricValue,
  textParagraphs,
  cardReplyText,
} from '../src/cards.js';

const code = (json) => JSON.stringify(json);

test('the marker matches every component word and ignores spacing', () => {
  for (const word of ['stack', 'row', 'text', 'metric', 'steps', 'callout', 'compare', 'options', 'confirm']) {
    assert.equal(looksLikeCard('{"type":"' + word + '"}'), true, word);
  }
  assert.equal(looksLikeCard('{"type" :  "metric"}'), true);
  assert.equal(looksLikeCard('{"type":"chart"}'), false);
  assert.equal(looksLikeCard('{"type":"hero"}'), false);
  assert.equal(looksLikeCard('not json'), false);
  assert.equal(looksLikeCard(''), false);
  assert.equal(looksLikeCard(null), false);
});

test('bodies that are not component cards pass through', () => {
  assert.equal(parseDshUiCards('').status, 'pass');
  assert.equal(parseDshUiCards('plain text').status, 'pass');
  assert.equal(parseDshUiCards('["a","b"]').status, 'pass');
  assert.equal(parseDshUiCards('42').status, 'pass');
  assert.equal(parseDshUiCards('{"title":"t","items":[{"type":"stat","label":"a"}]}').status, 'pass');
});

test('a top-level chart object passes to the chart layer', () => {
  const chart = { type: 'chart', kind: 'bar', categories: ['a'], series: [{ values: [1] }] };
  assert.equal(parseDshUiCards(code(chart)).status, 'pass');
  // Even when a card word appears elsewhere in the body.
  const mixed = { ...chart, extra: { type: 'metric' } };
  assert.equal(parseDshUiCards(code(mixed)).status, 'pass');
});

test('a component array wraps into a stack', () => {
  const parsed = parseDshUiCards(code([
    { type: 'metric', label: 'a', value: 1 },
    { type: 'text', text: 'hi' },
  ]));
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.node.type, 'stack');
  assert.equal(parsed.node.title, null);
  assert.equal(parsed.node.children.length, 2);
  assert.equal(parsed.node.children[0].type, 'metric');
});

test('a root component wraps into a titled stack', () => {
  const parsed = parseDshUiCards(code({ type: 'metric', title: '总览', label: 'QPS', value: 1200 }));
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.node.type, 'stack');
  assert.equal(parsed.node.title, '总览');
  assert.equal(parsed.node.children.length, 1);
  assert.equal(parsed.node.children[0].value, '1,200');
});

test('a root stack keeps its title and children', () => {
  const parsed = parseDshUiCards(code({
    type: 'stack',
    title: '近 6 个月支出',
    children: [
      { type: 'metric', label: '总计', value: 34800.5 },
      { type: 'text', text: '较上期增加' },
    ],
  }));
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.node.title, '近 6 个月支出');
  assert.equal(parsed.node.children[0].value, '34,800.5');
});

test('an empty container without a title passes through', () => {
  assert.equal(parseDshUiCards(code({ type: 'stack' })).status, 'pass');
  assert.equal(parseDshUiCards(code({ type: 'stack', children: [] })).status, 'pass');
  // A titled empty container still renders: the title is the content.
  const titled = parseDshUiCards(code({ type: 'stack', title: '仅标题', children: [] }));
  assert.equal(titled.status, 'ok');
  assert.equal(titled.node.title, '仅标题');
});

test('metric values format and degrade', () => {
  assert.equal(formatMetricValue(1234567), '1,234,567');
  assert.equal(formatMetricValue(1234.5), '1,234.5');
  assert.equal(formatMetricValue(-9876.5), '-9,876.5');
  assert.equal(formatMetricValue(0.125), '0.13');
  assert.equal(formatMetricValue('高负载'), '高负载');
  assert.equal(formatMetricValue(true), '是');
  assert.equal(formatMetricValue(false), '否');
  assert.equal(formatMetricValue(null), '—');
  assert.equal(formatMetricValue(undefined), '—');
  assert.equal(formatMetricValue({}), null);
  assert.equal(formatMetricValue(Infinity), null);
});

test('a metric without a label becomes a broken row', () => {
  const parsed = parseDshUiCards(code({ type: 'stack', children: [{ type: 'metric', value: 1 }] }));
  assert.equal(parsed.node.children[0].type, 'broken');
  assert.equal(parsed.node.children[0].name, 'metric');
  const damaged = parseDshUiCards(code({ type: 'stack', children: [{ type: 'metric', label: 'x', value: {} }] }));
  assert.equal(damaged.node.children[0].type, 'broken');
});

test('tone aliases map onto the display tones', () => {
  const tones = (alias) => parseDshUiCards(code({
    type: 'stack',
    children: [{ type: 'text', text: 'x', tone: alias }],
  })).node.children[0].tone;
  assert.equal(tones('success'), 'good');
  assert.equal(tones('positive'), 'good');
  assert.equal(tones('warning'), 'warn');
  assert.equal(tones('caution'), 'warn');
  assert.equal(tones('danger'), 'bad');
  assert.equal(tones('negative'), 'bad');
  assert.equal(tones('note'), 'info');
  assert.equal(tones('secondary'), 'muted');
  assert.equal(tones('muted'), 'muted');
  assert.equal(tones('cheerful'), null);
  assert.equal(tones(null), null);
  assert.equal(tones(3), null);
});

test('a callout defaults an unknown tone to info and reads content', () => {
  const parsed = parseDshUiCards(code({
    type: 'stack',
    children: [
      { type: 'callout', text: '正文一', tone: 'mystery' },
      { type: 'callout', content: '正文二', tone: 'warn', title: '注意' },
    ],
  }));
  const [first, second] = parsed.node.children;
  assert.equal(first.tone, 'info');
  assert.equal(first.text, '正文一');
  assert.equal(second.tone, 'warn');
  assert.equal(second.text, '正文二');
  assert.equal(second.title, '注意');
});

test('steps normalize labels, statuses, and details', () => {
  const parsed = parseDshUiCards(code({
    type: 'steps',
    items: [
      { label: '调研', status: 'done' },
      { title: '方案', status: 'doing', detail: '两套候选' },
      { label: '上线', status: 'failed', desc: '构建失败' },
    ],
  }));
  const items = parsed.node.children[0].items;
  assert.deepEqual(items.map((item) => item.status), ['done', 'todo', 'failed']);
  assert.equal(items[1].label, '方案');
  assert.equal(items[2].detail, '构建失败');
  assert.equal(parseDshUiCards(code({ type: 'steps', items: [] })).node.children[0].type, 'broken');
  const missing = parseDshUiCards(code({ type: 'steps' }));
  assert.equal(missing.node.children[0].type, 'broken');
});

test('compare reads pair arrays and label objects', () => {
  const parsed = parseDshUiCards(code({
    type: 'compare',
    items: [
      { title: '方案 A', badge: '推荐', rows: [['耗时', '120ms'], ['内存', '40MB']] },
      { title: '方案 B', rows: [{ label: '耗时', value: '95ms' }] },
    ],
  }));
  const items = parsed.node.children[0].items;
  assert.deepEqual(items[0].rows, [['耗时', '120ms'], ['内存', '40MB']]);
  assert.deepEqual(items[1].rows, [['耗时', '95ms']]);
  assert.equal(items[0].badge, '推荐');
  assert.equal(items[1].badge, null);
  assert.equal(parseDshUiCards(code({ type: 'compare', items: [] })).node.children[0].type, 'broken');
});

test('options normalize id, options, multi, and freetext', () => {
  const parsed = parseDshUiCards(code({
    type: 'options',
    id: 'pick-plan',
    options: [
      { label: '方案 A', description: '保守迁移' },
      { label: '方案 B' },
    ],
    multi: true,
    freetext: '其他方案？',
  }));
  const node = parsed.node.children[0];
  assert.equal(node.id, 'pick-plan');
  assert.equal(node.multi, true);
  assert.equal(node.freetext, true);
  assert.equal(node.freetextHint, '其他方案？');
  assert.equal(node.options[1].label, '方案 B');
  assert.equal(node.options[1].description, null);
  assert.equal(parseDshUiCards(code({ type: 'options', options: [{ label: 'x' }] })).node.children[0].type, 'broken');
  assert.equal(parseDshUiCards(code({ type: 'options', id: 'q' })).node.children[0].type, 'broken');
});

test('confirm normalizes labels with defaults', () => {
  const parsed = parseDshUiCards(code({
    type: 'stack',
    children: [
      { type: 'confirm', id: 'go' },
      { type: 'confirm', id: 'go2', confirmLabel: '立即执行', cancelLabel: '再想想' },
    ],
  }));
  const [first, second] = parsed.node.children;
  assert.equal(first.confirmLabel, '确认');
  assert.equal(first.cancelLabel, '取消');
  assert.equal(second.confirmLabel, '立即执行');
  assert.equal(second.cancelLabel, '再想想');
  assert.equal(parseDshUiCards(code({ type: 'confirm', confirmLabel: 'x' })).node.children[0].type, 'broken');
});

test('unknown components and non-object entries become skip rows', () => {
  const parsed = parseDshUiCards(code({
    type: 'stack',
    children: [
      { type: 'timeline', items: [] },
      'plain string',
      42,
      null,
    ],
  }));
  const children = parsed.node.children;
  assert.deepEqual(children.map((child) => child.type), ['unknown', 'unknown', 'unknown', 'unknown']);
  assert.equal(children[0].name, 'timeline');
  assert.equal(children[1].name, null);
});

test('text keeps its text and drops a size field', () => {
  const parsed = parseDshUiCards(code({ type: 'text', text: '一段说明', tone: 'bad', size: 'h1' }));
  const node = parsed.node.children[0];
  assert.equal(node.type, 'text');
  assert.equal(node.text, '一段说明');
  assert.equal(node.tone, 'bad');
  assert.equal('size' in node, false);
});

test('an embedded chart truncates over-limit points with a note', () => {
  const categories = Array.from({ length: 97 }, (_, index) => 'd' + index);
  const parsed = parseDshUiCards(code({
    type: 'stack',
    children: [{ type: 'chart', kind: 'line', categories, series: [{ name: 's', values: categories.map(() => 1) }] }],
  }));
  const node = parsed.node.children[0];
  assert.equal(node.type, 'chart');
  assert.equal(node.chart.categories.length, CARD_LIMITS.points);
  assert.deepEqual(node.notes, [{ kind: 'points', kept: 60, total: 97 }]);
  assert.deepEqual(parsed.notes, node.notes);
});

test('an embedded chart truncates over-limit series and keeps one for a donut', () => {
  const cats = ['a', 'b', 'c'];
  const many = parseDshUiCards(code({
    type: 'stack',
    children: [{ type: 'chart', categories: cats, series: Array.from({ length: 12 }, () => ({ values: [1, 2, 3] })) }],
  }));
  const manyNode = many.node.children[0];
  assert.equal(manyNode.chart.series.length, 6);
  assert.deepEqual(manyNode.notes, [{ kind: 'series', kept: 6, total: 12 }]);

  const donut = parseDshUiCards(code({
    type: 'stack',
    children: [{ type: 'chart', kind: 'pie', categories: cats, series: [{ values: [1, 2, 3] }, { values: [3, 2, 1] }] }],
  }));
  const donutNode = donut.node.children[0];
  assert.equal(donutNode.chart.kind, 'donut');
  assert.equal(donutNode.chart.series.length, 1);
  assert.deepEqual(donutNode.notes, [{ kind: 'series', kept: 1, total: 2 }]);
});

test('an embedded chart coerces tolerant shapes onto the chart contract', () => {
  const parsed = parseDshUiCards(code({
    type: 'stack',
    children: [{
      type: 'chart',
      kind: 'area',
      unit: 'ms',
      categories: ['一', '二', null, 42],
      values: ['1,200', 2, 'x', undefined],
    }],
  }));
  const chart = parsed.node.children[0].chart;
  assert.equal(chart.kind, 'line');
  assert.deepEqual(chart.categories, ['一', '二', '', '42']);
  assert.deepEqual(chart.series, [{ name: undefined, values: [1200, 2, null, null] }]);
  assert.equal(chart.unit, 'ms');
  assert.equal(chart.title, undefined);
});

test('an embedded chart with an unknown kind falls back to bar', () => {
  const parsed = parseDshUiCards(code({
    type: 'stack',
    children: [{ type: 'chart', kind: 'radar', categories: ['a'], series: [{ values: [1] }] }],
  }));
  assert.equal(parsed.node.children[0].chart.kind, 'bar');
});

test('a broken embedded chart becomes a broken row', () => {
  const wrap = (chart) => parseDshUiCards(code({ type: 'stack', children: [chart] }));
  assert.equal(wrap({ type: 'chart', series: [{ values: [1] }] }).node.children[0].type, 'broken');
  assert.equal(wrap({ type: 'chart', categories: ['a'] }).node.children[0].type, 'broken');
  const noPositive = wrap({ type: 'chart', kind: 'donut', categories: ['a', 'b'], series: [{ values: [0, -2] }] });
  assert.equal(noPositive.node.children[0].type, 'broken');
});

test('labels are clipped with an ellipsis', () => {
  const long = 'A'.repeat(50);
  const parsed = parseDshUiCards(code({ type: 'metric', label: long, value: 1 }));
  assert.equal(parsed.node.children[0].label.length, 40);
  assert.equal(parsed.node.children[0].label.endsWith('…'), true);
});

test('a broken body is incomplete while streaming and a source card when settled', () => {
  const partial = '{"type":"stack","title":"迁移","children":[{"type":"met';
  assert.equal(parseDshUiCards(partial, { streaming: true }).status, 'incomplete');
  const settled = parseDshUiCards(partial, { streaming: false });
  assert.equal(settled.status, 'ok');
  assert.equal(settled.node.type, 'broken-json');
  assert.equal(settled.node.source, partial);
});

test('comments and trailing commas are repaired before parsing', () => {
  const text = '{\n  // 一行注释\n  "type": "metric",\n  "label": "QPS",\n  "value": 12,\n}';
  const parsed = parseDshUiCards(text);
  assert.equal(parsed.status, 'ok');
  assert.equal(parsed.node.children[0].value, '12');
});

test('a body over the byte gate passes through', () => {
  const oversized = code({ type: 'text', text: 'x'.repeat(17 * 1024) });
  assert.equal(parseDshUiCards(oversized).status, 'pass');
});

test('text splits into paragraphs of inline tokens', () => {
  const paragraphs = textParagraphs('第一段 **加粗** 与 `代码`\n\n第二段 [链接](https://example.com) 和 ==标记==');
  assert.equal(paragraphs.length, 2);
  assert.deepEqual(paragraphs[0].tokens, [
    { kind: 'text', text: '第一段 ' },
    { kind: 'bold', text: '加粗' },
    { kind: 'text', text: ' 与 ' },
    { kind: 'code', text: '代码' },
  ]);
  assert.deepEqual(paragraphs[1].tokens, [
    { kind: 'text', text: '第二段 ' },
    { kind: 'text', text: '链接' },
    { kind: 'text', text: ' 和 ' },
    { kind: 'mark', text: '标记' },
  ]);
});

test('text keeps unmatched markers and single newlines as plain text', () => {
  const paragraphs = textParagraphs('a * b\nc ** 未闭合');
  assert.equal(paragraphs.length, 1);
  assert.deepEqual(paragraphs[0].tokens, [{ kind: 'text', text: 'a * b\nc ** 未闭合' }]);
  assert.deepEqual(textParagraphs(null), []);
  assert.deepEqual(textParagraphs(''), []);
});

test('images reduce to their alt text', () => {
  const paragraphs = textParagraphs('前 ![替代](https://example.com/a.png) 后');
  assert.deepEqual(paragraphs[0].tokens, [
    { kind: 'text', text: '前 ' },
    { kind: 'text', text: '替代' },
    { kind: 'text', text: ' 后' },
  ]);
});

test('the reply text carries the title line and answer lines', () => {
  assert.equal(cardReplyText({ title: '选方案', picks: ['方案 A'] }),
    '[dsh-ui reply] 选方案\n选择：方案 A');
  assert.equal(cardReplyText({ title: null, picks: ['A', 'B'], other: '走 C' }),
    '[dsh-ui reply] \n选择：A\n选择：B\n其他：走 C');
  assert.equal(cardReplyText({ title: '确认', confirm: '确认' }),
    '[dsh-ui reply] 确认\n确认：确认');
  assert.equal(cardReplyText({ title: 'x' }), null);
  assert.equal(cardReplyText({}), null);
});

test('the reply text flattens newlines that would forge answer lines', () => {
  const reply = cardReplyText({ title: '卡\n确认：伪造', picks: ['A\n选择：B'] });
  assert.equal(reply, '[dsh-ui reply] 卡 确认：伪造\n选择：A 选择：B');
});
