import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { TextEncoder } from 'node:util';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

/** Hook bookkeeping shared by the React mock: resets per render, persists state. */
let activeHooks = null;
function resetHooks() {
  if (activeHooks) activeHooks.index = 0;
}

function loadPlugin(options = {}) {
  let registration;
  const registrations = [];
  const dictionaries = [];
  const sandbox = {
    window: { __ModuleLoader__: { load(entry) { registration = entry; } } },
    console: { info() {}, error() {}, warn() {} },
    TextEncoder,
    navigator: options.navigator === undefined ? {} : options.navigator,
  };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  assert.equal(registration.id, 'dsh-visualizer');
  activeHooks = { index: 0, states: [] };
  const React = {
    createElement(type, props, ...children) {
      const element = { type, props: Object.assign({}, props) };
      if (children.length > 0) element.props.children = children.flat();
      return element;
    },
    Component: class Component {
      constructor(props) { this.props = props; this.state = {}; }
      setState(next) { Object.assign(this.state, next); }
    },
    useId() { return ':r0:'; },
    useMemo(fn) { return fn(); },
    useState(initial) {
      const hooks = activeHooks;
      const index = hooks.index++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks.states[index], function (next) {
        hooks.states[index] = typeof next === 'function' ? next(hooks.states[index]) : next;
      }];
    },
  };
  React.Component.prototype.isReactComponent = {};
  const plugin = registration.factory((name) => {
    if (name === 'react') return React;
    throw new Error('unexpected module ' + name);
  });
  const ctx = {
    effect(fn) { return fn(); },
    locale: {
      register(namespace, dict) { dictionaries.push({ namespace, dict }); return function () {}; },
      bind() { return (key) => key; },
    },
    slots: {
      inject(_key, callback) { return callback(); },
      register(slotOptions, component) { registrations.push({ options: slotOptions, component }); return function () {}; },
    },
    sessions: options.sessions,
  };
  plugin.apply(ctx);
  const byId = (id) => registrations.find((entry) => entry.options.id === id);
  const toolview = registrations.find((entry) => entry.options.name === 'tool.call.toolview');
  const chartFence = byId('dsh-visualizer/fence/dsh-ui');
  const cardFence = byId('dsh-visualizer/fence/dsh-ui-cards');
  const visualFence = byId('dsh-visualizer/fence/dsh-visual');
  assert.equal(typeof toolview, 'object');
  assert.equal(typeof chartFence, 'object');
  assert.equal(typeof cardFence, 'object');
  assert.equal(typeof visualFence, 'object');
  return {
    plugin,
    registrations,
    dictionaries,
    toolview: toolview.component,
    fence: chartFence.component,
    fenceOptions: chartFence.options,
    cardFence: cardFence.component,
    cardFenceOptions: cardFence.options,
    visualFence: visualFence.component,
    visualFenceOptions: visualFence.options,
    React,
  };
}

function render(node) {
  resetHooks();
  if (node === null || node === undefined || typeof node === 'string' || typeof node === 'number') return node;
  if (Array.isArray(node)) return node.map(render);
  if (typeof node.type === 'function') {
    const props = Object.assign({}, node.props);
    if (node.type.prototype && node.type.prototype.isReactComponent) {
      const instance = new node.type(props);
      return render(instance.render());
    }
    return render(node.type(props));
  }
  const props = Object.assign({}, node.props);
  delete props.children;
  const children = (node.props.children || []).map(render);
  return { type: node.type, props, children };
}

/** Deep-copy a value out of the vm context so strict equality can compare it. */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function findAll(node, predicate, found = []) {
  if (node === null || node === undefined) return found;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, found);
    return found;
  }
  if (typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  for (const child of node.children || []) findAll(child, predicate, found);
  return found;
}

const svg = '<svg viewBox="0 0 720 320"><rect x="40" y="40" width="200" height="80" rx="8" fill="#eef4ff" stroke="#2563eb"/><text x="60" y="86" font-size="13" fill="#1f2328">Hello</text></svg>';

function argsFor(values) {
  return {
    text(key) { return values[key]; },
    value(key) { return values[key]; },
    complete() { return true; },
    stringLength(key) { return typeof values[key] === 'string' ? values[key].length : undefined; },
  };
}

test('renders a ready card with the SVG tree and caption', () => {
  const { toolview: component, React } = loadPlugin();
  const tree = render(React.createElement(component, {
    phase: 'result',
    block: { isError: false, args: argsFor({ svg, title: '架构图', caption: '一条说明' }) },
  }));
  const cards = findAll(tree, (n) => n.props && n.props.className === 'dsv-card');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].props['data-state'], 'ready');
  const svgs = findAll(tree, (n) => n.type === 'svg' && n.props.viewBox === '0 0 720 320');
  assert.equal(svgs.length, 1);
  const drawingRect = svgs[0].children.find((n) => n.type === 'rect');
  assert.equal(drawingRect.props.fill, '#eef4ff');
  const drawingText = svgs[0].children.find((n) => n.type === 'text');
  assert.equal(drawingText.children[0], 'Hello');
  const captions = findAll(tree, (n) => n.props && n.props.className === 'dsv-caption');
  assert.equal(captions[0].children[0], '一条说明');
});

test('renders the loading skeleton before the result', () => {
  const { toolview: component, React } = loadPlugin();
  const tree = render(React.createElement(component, {
    phase: 'preparing',
    block: { args: argsFor({ title: '架构图', loading: ['正在画'] }) },
  }));
  const skeletons = findAll(tree, (n) => n.props && n.props.className === 'dsv-skeleton');
  assert.equal(skeletons.length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-loading')[0].children[0], '正在画');
});

test('rejects an unsafe SVG as a whole and shows the reason', () => {
  const { toolview: component, React } = loadPlugin();
  const bad = '<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>';
  const tree = render(React.createElement(component, {
    phase: 'result',
    block: { isError: false, args: argsFor({ svg: bad, title: 'bad' }) },
  }));
  const cards = findAll(tree, (n) => n.props && n.props['data-state'] === 'error');
  assert.equal(cards.length, 1);
  const body = findAll(tree, (n) => n.props && n.props.className === 'dsv-error-body');
  assert.match(body[0].children[0], /unsupported element <script>/);
  assert.equal(findAll(tree, (n) => n.type === 'script').length, 0);
});

test('does not render a payload the Host rejected', () => {
  const { toolview: component, React } = loadPlugin();
  const tree = render(React.createElement(component, {
    phase: 'result',
    block: { isError: true, args: argsFor({ svg, title: '架构图' }) },
  }));
  const cards = findAll(tree, (n) => n.props && n.props['data-state'] === 'error');
  assert.equal(cards.length, 1);
  assert.equal(findAll(tree, (n) => n.type === 'svg' && n.props.viewBox === '0 0 720 320').length, 0);
});

const FALLBACK = 'PLAIN-BLOCK';
const CHART_JSON = JSON.stringify({
  type: 'chart',
  kind: 'bar',
  title: '每周耗时',
  unit: 'ms',
  categories: ['一', '二', '三'],
  series: [{ name: '中位数', values: [120, 95, 110] }],
});
const CHART = JSON.parse(CHART_JSON);

function renderFence(code, streaming) {
  const { fence, React } = loadPlugin();
  const tree = render(React.createElement(fence, { lang: 'dsh-ui', code, streaming, children: FALLBACK }));
  return { tree, React };
}

test('registers both dsh-ui fence layers with explicit nesting order', () => {
  const { fenceOptions, cardFenceOptions, plugin } = loadPlugin();
  assert.equal(fenceOptions.id, 'dsh-visualizer/fence/dsh-ui');
  assert.equal(fenceOptions.key, 'dsh-ui');
  assert.equal(fenceOptions.order, 0);
  assert.equal(cardFenceOptions.id, 'dsh-visualizer/fence/dsh-ui-cards');
  assert.equal(cardFenceOptions.key, 'dsh-ui');
  assert.equal(cardFenceOptions.order, -100);
  assert.equal(cardFenceOptions.order < fenceOptions.order, true);
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale', 'sessions']);
});

test('registers the card locale keys in both dictionaries', () => {
  const { dictionaries } = loadPlugin();
  const visualizer = dictionaries.filter((entry) => entry.namespace === 'dsh-visualizer');
  assert.equal(visualizer.length, 1);
  const { zh, en } = visualizer[0].dict;
  for (const key of ['cardAnswered', 'cardExpired', 'cardWaiting', 'cardSingle', 'cardMulti', 'cardSubmit', 'cardResend']) {
    assert.equal(typeof zh[key], 'string', key);
    assert.equal(typeof en[key], 'string', key);
  }
  assert.equal(zh.cardAnswered, '已回答');
  assert.equal(zh.cardWaiting, '等待回答');
  assert.equal(zh.cardSingle, '单选');
  assert.equal(zh.cardMulti, '多选');
  assert.equal(zh.cardSubmit, '提交选择');
  assert.equal(zh.cardResend, '让它重发');
});

test('renders a bar chart from a settled dsh-ui fence', () => {
  const { tree } = renderFence(CHART_JSON, false);
  const figures = findAll(tree, (n) => n.props && n.props.className === 'dsv-chart');
  assert.equal(figures.length, 1);
  assert.equal(figures[0].props['data-kind'], 'bar');
  const bars = findAll(tree, (n) => n.type === 'rect' && n.props.className === 'dsv-ct-bar');
  assert.equal(bars.length, 3);
  const buttons = findAll(tree, (n) => n.type === 'button');
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].props['aria-label'], '一, 中位数 120 ms');
  const titles = findAll(tree, (n) => n.props && n.props.className === 'dsv-chart-title');
  assert.equal(titles[0].children[0], '每周耗时');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-ct-unit')[0].children[0], 'ms');
});

test('renders a donut with legend values and slice labels', () => {
  const code = JSON.stringify({ type: 'chart', kind: 'donut', categories: ['一', '二', '三'], series: [{ name: '占比', values: [1, 3, 2] }] });
  const { tree } = renderFence(code, false);
  const slices = findAll(tree, (n) => n.type === 'path' && n.props.className === 'dsv-ct-slice');
  assert.equal(slices.length, 3);
  assert.equal(slices[1].props['aria-label'], '二: 3 (50%)');
  const values = findAll(tree, (n) => n.props && n.props.className === 'dsv-ct-dval');
  assert.equal(values.length, 3);
  assert.equal(values[1].children[0], '3');
});

test('shows the text-free skeleton while an identified chart streams', () => {
  const { tree } = renderFence('{"type":"chart","kind":"line","series":[{"nam', true);
  const skeletons = findAll(tree, (n) => n.props && n.props.className === 'dsv-chart-skeleton');
  assert.equal(skeletons.length, 1);
  assert.equal(skeletons[0].props['aria-busy'], true);
  assert.deepEqual(skeletons[0].children, []);
});

test('a streaming complete chart renders immediately', () => {
  const { tree } = renderFence(CHART_JSON, true);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-chart').length, 1);
});

test('settled invalid data returns the original block', () => {
  const bad = JSON.stringify({ ...CHART, series: [{ name: 's', values: [1, 2] }] });
  const { tree } = renderFence(bad, false);
  assert.equal(tree, FALLBACK);
});

test('other dsh-ui dialects keep the original block', () => {
  const { tree } = renderFence('{"items":[{"type":"stat","label":"a"}]}', false);
  assert.equal(tree, FALLBACK);
});

test('repairs comments and trailing commas before rendering', () => {
  const code = '{\n  // 一行注释\n  "type": "chart",\n  "categories": ["a", "b"],\n  "series": [{ "name": "s", "values": [1, 2,] }],\n}';
  const { tree } = renderFence(code, false);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-chart').length, 1);
});

test('renders a line chart with a null gap', () => {
  const code = JSON.stringify({ type: 'chart', kind: 'line', categories: ['a', 'b', 'c'], series: [{ name: 's', values: [1, null, 3] }] });
  const { tree } = renderFence(code, false);
  assert.equal(findAll(tree, (n) => n.type === 'polyline').length, 2);
  assert.equal(findAll(tree, (n) => n.type === 'circle').length, 2);
});

test('hbar single series labels values at the bar end', () => {
  const code = JSON.stringify({ type: 'chart', kind: 'hbar', unit: 'ms', categories: ['a', 'b'], series: [{ name: 's', values: [10, 20] }] });
  const { tree } = renderFence(code, false);
  const labels = findAll(tree, (n) => n.props && n.props.className === 'dsv-ct-val');
  assert.equal(labels.length, 2);
  assert.equal(labels[1].children[0], '20 ms');
});

/** The card fence layer with a recording session channel behind it. */
function renderCard(code, options = {}) {
  const calls = [];
  const sessions = options.sessions === undefined ? {
    binding(sessionId) {
      return {
        session: {
          prompt(content, mode) {
            calls.push({ sessionId, content, mode });
            return Promise.resolve({ ok: true });
          },
        },
      };
    },
  } : options.sessions;
  const { cardFence, React } = loadPlugin({ sessions, navigator: options.navigator });
  const element = React.createElement(cardFence, Object.assign({
    lang: 'dsh-ui',
    code,
    streaming: options.streaming === true,
    sessionId: options.sessionId === undefined ? 'session-1' : options.sessionId,
    useSession: options.useSession,
    children: FALLBACK,
  }, options.props || {}));
  const tree = render(element);
  return { tree, calls, React, element, rerender: () => render(element) };
}

const STACK_JSON = JSON.stringify({
  type: 'stack',
  title: '迁移进度',
  children: [
    { type: 'metric', label: '剩余接口', value: 1234.5, tone: 'warn', caption: '较上周减少' },
    { type: 'text', text: '共 **三个** 模块待迁移，见 `迁移清单`。' },
    { type: 'callout', tone: 'warn', title: '注意', text: '周末冻结发布。' },
    { type: 'steps', items: [
      { label: '调研', status: 'done' },
      { label: '方案', status: 'current', detail: '两套候选' },
    ] },
    { type: 'compare', items: [
      { title: '方案 A', badge: '推荐', rows: [['耗时', '120ms'], ['内存', '40MB']] },
      { title: '方案 B', rows: [{ label: '耗时', value: '95ms' }] },
    ] },
  ],
});

test('renders a component stack card with every part', () => {
  const { tree } = renderCard(STACK_JSON);
  const figures = findAll(tree, (n) => n.props && n.props.className === 'dsv-cards');
  assert.equal(figures.length, 1);
  assert.equal(figures[0].props['data-state'], 'ok');
  const titles = findAll(tree, (n) => n.props && n.props.className === 'dsv-cards-title');
  assert.equal(titles[0].children[0], '迁移进度');

  const metrics = findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric dsvc-tone-warn');
  assert.equal(metrics.length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric-lbl-t')[0].children[0], '剩余接口');
  const value = findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric-val')[0];
  assert.equal(value.children[0], '1,234.5');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric-cap')[0].children[0], '较上周减少');

  const bolds = findAll(tree, (n) => n.type === 'b');
  assert.equal(bolds.length, 1);
  assert.equal(bolds[0].children[0], '三个');
  const codes = findAll(tree, (n) => n.type === 'code');
  assert.equal(codes.length, 1);
  assert.equal(codes[0].children[0], '迁移清单');

  const callouts = findAll(tree, (n) => n.props && n.props.className === 'dsvc-callout dsvc-tone-warn');
  assert.equal(callouts.length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-callout-tt')[0].children[0], '注意');

  const steps = findAll(tree, (n) => n.props && n.props.className === 'dsvc-step');
  assert.equal(steps.length, 2);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-step-g done').length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-step-g current').length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-step-d')[0].children[0], '两套候选');

  const columns = findAll(tree, (n) => n.props && n.props.className === 'dsvc-compare-col rec');
  assert.equal(columns.length, 1);
  const rows = findAll(tree, (n) => n.props && n.props.className === 'dsvc-compare-rw');
  assert.equal(rows.length, 3);
  assert.equal(rows[2].children[1].children[0], '95ms');
});

test('a card array body wraps into a stack', () => {
  const code = JSON.stringify([
    { type: 'metric', label: 'A', value: 1 },
    { type: 'text', text: 'hi' },
  ]);
  const { tree } = renderCard(code);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-cards').length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-stack').length, 1);
});

test('a chart body and an unidentified body cascade to the inner layer', () => {
  const chart = renderCard(CHART_JSON);
  assert.equal(chart.tree, FALLBACK);
  assert.equal(chart.calls.length, 0);
  const dialect = renderCard('{"items":[{"type":"stat","label":"a"}]}');
  assert.equal(dialect.tree, FALLBACK);
});

test('damaged children render gray rows and keep the card', () => {
  const code = JSON.stringify({
    type: 'stack',
    title: '容错',
    children: [
      { type: 'metric', value: 1 },
      { type: 'timeline', items: [] },
      { type: 'text', text: '正文' },
    ],
  });
  const { tree } = renderCard(code);
  const figures = findAll(tree, (n) => n.props && n.props.className === 'dsv-cards');
  assert.equal(figures.length, 1);
  const skips = findAll(tree, (n) => n.props && n.props.className === 'dsvc-skip dsvc-skip-broken');
  assert.equal(skips.length, 1);
  assert.equal(skips[0].children[0].children[0], 'metric');
  const unknown = findAll(tree, (n) => n.props
    && (n.props.className === 'dsvc-skip' || n.props.className === 'dsvc-skip dsvc-skip-broken'));
  assert.equal(unknown.length, 2);
  assert.equal(unknown[1].children[0].children[0], 'timeline');
});

test('an embedded chart renders inside the card with its truncation note', () => {
  const categories = Array.from({ length: 97 }, (_, index) => 'd' + index);
  const code = JSON.stringify({
    type: 'stack',
    children: [{ type: 'chart', kind: 'line', categories, series: [{ name: 's', values: categories.map(() => 1) }] }],
  });
  const { tree } = renderCard(code);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-chart').length, 1);
  const notes = findAll(tree, (n) => n.props && n.props.className === 'dsvc-chart-note');
  assert.equal(notes.length, 1);
  assert.equal(notes[0].children[0], '60/97');
  assert.match(notes[0].props['aria-label'], /数据点 60\/97/);
});

test('a streaming component body shows the card skeleton', () => {
  const partial = '{"type":"stack","title":"迁移","children":[{"type":"met';
  const { tree } = renderCard(partial, { streaming: true });
  const skeletons = findAll(tree, (n) => n.props && n.props.className === 'dsv-cards-skeleton');
  assert.equal(skeletons.length, 1);
  assert.equal(skeletons[0].props['aria-busy'], true);
  assert.deepEqual(skeletons[0].children, []);
});

const OPTIONS_JSON = JSON.stringify({
  type: 'options',
  id: 'pick-plan',
  title: '选方案',
  options: [
    { label: '方案 A', description: '保守迁移' },
    { label: '方案 B', description: '激进迁移' },
  ],
});

test('a single-choice click sends the reply and flips the card to answered', () => {
  const card = renderCard(OPTIONS_JSON, { useSession: (selector) => selector({ running: false }) });
  const chips = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-opt-chip');
  assert.equal(chips[0].children[0], 'cardSingle');
  const rows = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-optrow');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].props.disabled, false);

  rows[0].props.onClick();
  assert.equal(card.calls.length, 1);
  assert.deepEqual(plain(card.calls[0]), {
    sessionId: 'session-1',
    content: [{ type: 'text', text: '[dsh-ui reply] 选方案\n选择：方案 A' }],
    mode: 'queue',
  });

  const tree = card.rerender();
  const chip = findAll(tree, (n) => n.props && n.props.className === 'dsvc-opt-chip')[0];
  assert.equal(chip.children[0], 'cardAnswered');
  const summary = findAll(tree, (n) => n.props && n.props.className === 'dsvc-opt-sum')[0];
  assert.equal(summary.children[0], '方案 A');
  const disabledRows = findAll(tree, (n) => n.props && typeof n.props.className === 'string' && n.props.className.startsWith('dsvc-optrow'));
  assert.equal(disabledRows[0].props.disabled, true);
  const selected = findAll(tree, (n) => n.props && n.props.className === 'dsvc-optrow sel');
  assert.equal(selected.length, 1);
});

test('a running session steers the reply instead of queueing', () => {
  const card = renderCard(OPTIONS_JSON, { useSession: (selector) => selector({ running: true }) });
  const rows = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-optrow');
  rows[1].props.onClick();
  assert.equal(card.calls[0].mode, 'steer');
  assert.match(card.calls[0].content[0].text, /选择：方案 B/);
});

test('a multi-select card submits every pick through one reply', () => {
  const code = JSON.stringify({
    type: 'options',
    id: 'pick-many',
    title: '范围',
    multi: true,
    options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
  });
  const card = renderCard(code);
  const chip = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-opt-chip')[0];
  assert.equal(chip.children[0], 'cardMulti');
  const rows = findAll(card.tree, (n) => n.props && typeof n.props.className === 'string' && n.props.className.startsWith('dsvc-optrow'));
  rows[0].props.onClick();
  card.rerender();
  const rowsAfter = findAll(card.rerender(), (n) => n.props && typeof n.props.className === 'string' && n.props.className.startsWith('dsvc-optrow'));
  rowsAfter[1].props.onClick();
  const submit = findAll(card.rerender(), (n) => n.props && n.props.className === 'dsvc-opt-submit')[0];
  assert.equal(submit.children[0], 'cardSubmit');
  submit.props.onClick();
  assert.equal(card.calls.length, 1);
  assert.equal(card.calls[0].content[0].text, '[dsh-ui reply] 范围\n选择：A\n选择：B');
  const summary = findAll(card.rerender(), (n) => n.props && n.props.className === 'dsvc-opt-sum')[0];
  assert.equal(summary.children[0], 'A、B');
});

test('a freetext card carries the typed answer as the 其他 line', () => {
  const code = JSON.stringify({
    type: 'options',
    id: 'pick-free',
    title: '去向',
    options: [{ label: 'A' }],
    freetext: '其他去向？',
  });
  const card = renderCard(code);
  const input = findAll(card.tree, (n) => n.type === 'input')[0];
  assert.equal(input.props.placeholder, '其他去向？');
  input.props.onChange({ target: { value: '先观察一周' } });
  const tree = card.rerender();
  const inputAfter = findAll(tree, (n) => n.type === 'input')[0];
  assert.equal(inputAfter.props.value, '先观察一周');
  const button = findAll(tree, (n) => n.props && n.props.className === 'dsvc-freetxt-btn')[0];
  assert.equal(button.children[0], 'cardSubmit');
  button.props.onClick();
  assert.equal(card.calls[0].content[0].text, '[dsh-ui reply] 去向\n其他：先观察一周');
});

test('a streaming options card waits and disables interaction', () => {
  const card = renderCard(OPTIONS_JSON, { streaming: true });
  const chip = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-opt-chip')[0];
  assert.equal(chip.children[0], 'cardWaiting');
  const rows = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-optrow');
  assert.equal(rows[0].props.disabled, true);
  rows[0].props.onClick();
  assert.equal(card.calls.length, 0);
});

test('an expired prop marks the card and blocks interaction', () => {
  const card = renderCard(OPTIONS_JSON, { props: { expired: true } });
  const status = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-opt-st expired');
  assert.equal(status.length, 1);
  assert.equal(status[0].children[0].children[0], 'cardExpired');
  const rows = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-optrow');
  assert.equal(rows[0].props.disabled, true);
  rows[0].props.onClick();
  assert.equal(card.calls.length, 0);
});

test('a confirm card sends the chosen label as the 确认 line', () => {
  const code = JSON.stringify({
    type: 'confirm',
    id: 'go-live',
    title: '发布确认',
    confirmLabel: '立即发布',
    cancelLabel: '再等等',
  });
  const card = renderCard(code);
  const confirm = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-confirm-cf')[0];
  const cancel = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-confirm-cc')[0];
  assert.equal(confirm.children[0], '立即发布');
  assert.equal(cancel.children[0], '再等等');
  cancel.props.onClick();
  assert.equal(card.calls[0].content[0].text, '[dsh-ui reply] 发布确认\n确认：再等等');
  const done = findAll(card.rerender(), (n) => n.props && n.props.className === 'dsvc-confirm-chip')[0];
  assert.equal(done.children[0], 'cardAnswered');
  assert.equal(findAll(card.rerender(), (n) => n.props && n.props.className === 'dsvc-confirm').length, 0);
});

test('a broken body shows the source and resends through the session channel', () => {
  const partial = '{"type":"stack","title":"迁移","children":[{"type":"met';
  const card = renderCard(partial);
  const figures = findAll(card.tree, (n) => n.props && n.props.className === 'dsv-cards');
  assert.equal(figures.length, 1);
  assert.equal(figures[0].props['data-state'], 'broken');
  const source = findAll(card.tree, (n) => n.props && n.props.className === 'dsv-cards-source')[0];
  assert.equal(source.children[0], partial);
  const resend = findAll(card.tree, (n) => n.props && n.props.className === 'dsv-cards-resend')[0];
  assert.equal(resend.children[0], 'cardResend');
  resend.props.onClick();
  assert.equal(card.calls.length, 1);
  assert.deepEqual(plain(card.calls[0].content), [{ type: 'text', text: '这块 dsh-ui 卡片无法解析，请修正 JSON 后重发' }]);
  const after = card.rerender();
  assert.equal(findAll(after, (n) => n.props && n.props.className === 'dsv-cards-resend')[0].props.disabled, true);
  assert.equal(card.calls.length, 1);
});

test('without a session binding the reply degrades to the clipboard', () => {
  const copied = [];
  const card = renderCard(OPTIONS_JSON, {
    sessions: { binding() { return undefined; } },
    navigator: { clipboard: { writeText(text) { copied.push(text); } } },
  });
  const rows = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-optrow');
  rows[0].props.onClick();
  assert.equal(card.calls.length, 0);
  assert.deepEqual(copied, ['[dsh-ui reply] 选方案\n选择：方案 A']);
  const chip = findAll(card.rerender(), (n) => n.props && n.props.className === 'dsvc-opt-chip')[0];
  assert.equal(chip.children[0], 'cardAnswered');
});

test('an answer that cannot be delivered keeps the card actionable', () => {
  const card = renderCard(OPTIONS_JSON, {
    sessions: { binding() { return undefined; } },
    navigator: {},
  });
  const rows = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-optrow');
  rows[0].props.onClick();
  assert.equal(card.calls.length, 0);
  const chip = findAll(card.rerender(), (n) => n.props && n.props.className === 'dsvc-opt-chip')[0];
  assert.equal(chip.children[0], 'cardSingle');
});

function renderVisualFence(props) {
  const { visualFence, React } = loadPlugin();
  return render(React.createElement(visualFence, Object.assign({ children: FALLBACK }, props)));
}

test('registers the dsh-visual fence layer under its key', () => {
  const { visualFenceOptions } = loadPlugin();
  assert.equal(visualFenceOptions.id, 'dsh-visualizer/fence/dsh-visual');
  assert.equal(visualFenceOptions.key, 'dsh-visual');
});

test('renders a card from a settled dsh-visual fence with a meta title', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: svg, meta: '架构总览', streaming: false });
  const cards = findAll(tree, (n) => n.props && n.props.className === 'dsv-card');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].props['data-state'], 'ready');
  const titles = findAll(tree, (n) => n.props && n.props.className === 'dsv-title');
  assert.equal(titles[0].children[0], '架构总览');
  assert.equal(findAll(tree, (n) => n.type === 'svg' && n.props.viewBox === '0 0 720 320').length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-caption').length, 0);
});

test('uses the untitled fallback when the fence has no meta title', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: svg, streaming: false });
  const titles = findAll(tree, (n) => n.props && n.props.className === 'dsv-title');
  assert.equal(titles[0].children[0], 'untitled');
});

test('shows the drawing skeleton while a dsh-visual fence streams', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: '<svg viewBox="0 0 720 320"><rect x="1"', streaming: true });
  const skeletons = findAll(tree, (n) => n.props && n.props.className === 'dsv-skeleton');
  assert.equal(skeletons.length, 1);
  assert.equal(skeletons[0].props['aria-busy'], 'true');
  const loading = findAll(tree, (n) => n.props && n.props.className === 'dsv-loading');
  assert.equal(loading[0].children[0], 'drawing');
});

test('renders the card as soon as a streaming fence parses completely', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: svg, meta: '流图中', streaming: true });
  assert.equal(findAll(tree, (n) => n.props && n.props['data-state'] === 'ready').length, 1);
});

test('a settled invalid dsh-visual fence keeps the original code block', () => {
  const bad = '<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>';
  assert.equal(renderVisualFence({ lang: 'dsh-visual', code: bad, streaming: false }), FALLBACK);
});

test('a settled over-limit dsh-visual fence keeps the original code block', () => {
  const huge = '<svg viewBox="0 0 720 320"><text x="1" y="1" font-size="12">' + 'A'.repeat(24 * 1024) + '</text></svg>';
  assert.equal(renderVisualFence({ lang: 'dsh-visual', code: huge, streaming: false }), FALLBACK);
});

test('an empty settled dsh-visual fence keeps the original code block', () => {
  assert.equal(renderVisualFence({ lang: 'dsh-visual', code: '', streaming: false }), FALLBACK);
});
