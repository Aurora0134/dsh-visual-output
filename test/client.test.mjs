import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { TextEncoder } from 'node:util';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

/**
 * Hook bookkeeping for the React mock: one store per component function, so
 * nested hookful children (the mermaid card beside its preparing and
 * fullscreen children) keep independent state, and one component's state
 * persists across rerenders.
 */
let activeHooks = null;
const hookStores = new Map();
function hooksFor(type) {
  let entry = hookStores.get(type);
  if (entry === undefined) {
    entry = { index: 0, states: [] };
    hookStores.set(type, entry);
  }
  return entry;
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
    document: options.document,
    getComputedStyle: options.getComputedStyle,
    matchMedia: options.matchMedia,
    MutationObserver: options.MutationObserver,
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
    useEffect(fn, deps) {
      const hooks = activeHooks;
      const index = hooks.index++;
      if (!(index in hooks.states)) hooks.states[index] = { deps: undefined, cleanup: null };
      const entry = hooks.states[index];
      const changed = entry.deps === undefined || deps === undefined
        || deps.length !== entry.deps.length
        || deps.some((d, i) => d !== entry.deps[i]);
      if (changed) {
        entry.deps = deps;
        if (typeof entry.cleanup === 'function') entry.cleanup();
        entry.cleanup = typeof fn === 'function' ? fn() : null;
      }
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
  const mermaidFence = byId('dsh-visualizer/fence/mermaid');
  assert.equal(typeof toolview, 'object');
  assert.equal(typeof chartFence, 'object');
  assert.equal(typeof cardFence, 'object');
  assert.equal(typeof visualFence, 'object');
  assert.equal(typeof mermaidFence, 'object');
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
    mermaidFence: mermaidFence.component,
    mermaidFenceOptions: mermaidFence.options,
    sandboxWindow: sandbox.window,
    React,
  };
}

function render(node) {
  if (node === null || node === undefined || typeof node === 'string' || typeof node === 'number') return node;
  if (Array.isArray(node)) return node.map(render);
  if (typeof node.type === 'function') {
    const props = Object.assign({}, node.props);
    if (node.type.prototype && node.type.prototype.isReactComponent) {
      const instance = new node.type(props);
      return render(instance.render());
    }
    const previous = activeHooks;
    activeHooks = hooksFor(node.type);
    activeHooks.index = 0;
    try {
      return render(node.type(props));
    } finally {
      activeHooks = previous;
    }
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
  for (const key of ['cardAnswered', 'cardExpired', 'cardWaiting', 'cardSingle', 'cardMulti', 'cardSubmit', 'cardResend', 'cardInteractive']) {
    assert.equal(typeof zh[key], 'string', key);
    assert.equal(typeof en[key], 'string', key);
  }
  assert.equal(zh.cardAnswered, '已回答');
  assert.equal(zh.cardInteractive, '可交互内容');
  assert.equal(en.cardInteractive, 'Interactive content');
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
  // A body naming an unknown component stays unidentified for both layers.
  const unidentified = renderCard('{"type":"mystery","x":1}');
  assert.equal(unidentified.tree, FALLBACK);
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

/**
 * The host shape: the model writes the title as the line after the language
 * word, so MarkdownDelegateFenceInfo delivers it inside code (the body
 * without its closing newline) and leaves meta undefined; the layer must
 * lift it off before the SVG parse. HOST_SVG is a real dsh-visual fence
 * captured in this session.
 */
const HOST_TITLE = 'dsh-visualizer 迁移方案 · 目标架构';
const HOST_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 580" font-family="-apple-system,'Segoe UI','PingFang SC',sans-serif">
  <rect x="40" y="64" width="160" height="56" rx="8" fill="#f6f8fa" stroke="#d0d7de"/>
  <text x="56" y="88" font-size="13" font-weight="600" fill="#1f2328">模型回复消息</text>
  <text x="56" y="108" font-size="11" fill="#57606a">dsh-ui / mermaid 围栏</text>
  <rect x="40" y="160" width="160" height="88" rx="8" fill="#f6f8fa" stroke="#d0d7de"/>
  <text x="56" y="184" font-size="13" font-weight="600" fill="#1f2328">宿主 ChatView</text>
  <text x="56" y="202" font-size="11" fill="#1f2328">markdown.fence slot</text>
  <text x="56" y="218" font-size="11" fill="#1f2328">entryKey = 语言词</text>
  <text x="56" y="234" font-size="11" fill="#57606a">宿主代码零改动</text>
  <rect x="40" y="384" width="160" height="64" rx="8" fill="#f6f8fa" stroke="#d0d7de"/>
  <text x="56" y="408" font-size="13" font-weight="600" fill="#1f2328">宿主原生层</text>
  <text x="56" y="426" font-size="11" fill="#1f2328">math / diff / patch</text>
  <text x="56" y="442" font-size="11" fill="#57606a">不迁移 · 不动</text>
  <rect x="232" y="56" width="448" height="372" rx="8" fill="none" stroke="#d0d7de" stroke-dasharray="4 4"/>
  <text x="248" y="78" font-size="11" fill="#57606a">dsh-visualizer 客户端半（新增=青 · 现有=蓝）</text>
  <rect x="248" y="92" width="180" height="60" rx="8" fill="#f6f8fa" stroke="#0d9488"/>
  <text x="264" y="114" font-size="13" font-weight="600" fill="#0d9488">CardFenceLayer 新增</text>
  <text x="264" y="132" font-size="11" fill="#1f2328">key dsh-ui · order 靠前</text>
  <text x="264" y="146" font-size="11" fill="#1f2328">12 组件 + tone + genui</text>
  <rect x="248" y="168" width="180" height="60" rx="8" fill="#f6f8fa" stroke="#2563eb"/>
  <text x="264" y="190" font-size="13" font-weight="600" fill="#2563eb">ChartFenceLayer 现有</text>
  <text x="264" y="208" font-size="11" fill="#1f2328">key dsh-ui 级联兜底</text>
  <text x="264" y="222" font-size="11" fill="#57606a">chart 已覆盖 · 不动</text>
  <rect x="248" y="244" width="180" height="60" rx="8" fill="#f6f8fa" stroke="#0d9488"/>
  <text x="264" y="266" font-size="13" font-weight="600" fill="#0d9488">MermaidFence 新增</text>
  <text x="264" y="284" font-size="11" fill="#1f2328">key mermaid</text>
  <text x="264" y="298" font-size="11" fill="#1f2328">CDN import · 离线显源码</text>
  <rect x="248" y="320" width="180" height="44" rx="8" fill="#f6f8fa" stroke="#2563eb"/>
  <text x="264" y="342" font-size="13" font-weight="600" fill="#2563eb">VisualFenceLayer 现有</text>
  <text x="264" y="358" font-size="11" fill="#57606a">key dsh-visual · 不动</text>
  <rect x="480" y="92" width="200" height="104" rx="8" fill="#f6f8fa" stroke="#d0d7de"/>
  <text x="496" y="116" font-size="13" font-weight="600" fill="#1f2328">React 渲染</text>
  <text x="496" y="134" font-size="11" fill="#1f2328">组件卡 / 图表 / 骨架屏</text>
  <text x="496" y="150" font-size="11" fill="#1f2328">ErrorBoundary 兜底</text>
  <text x="496" y="166" font-size="11" fill="#1f2328">主题跟随 CSS 变量</text>
  <rect x="480" y="228" width="200" height="100" rx="8" fill="#f6f8fa" stroke="#0d9488"/>
  <text x="496" y="252" font-size="13" font-weight="600" fill="#0d9488">交互回传 新增</text>
  <text x="496" y="270" font-size="11" fill="#1f2328">options / confirm 点击</text>
  <text x="496" y="286" font-size="11" fill="#1f2328">「让它重发」按钮</text>
  <text x="496" y="302" font-size="11" fill="#1f2328">session.prompt 注入</text>
  <text x="496" y="318" font-size="11" fill="#1f2328">[dsh-ui reply] 用户消息</text>
  <rect x="480" y="448" width="200" height="76" rx="8" fill="#f6f8fa" stroke="#d0d7de"/>
  <text x="496" y="472" font-size="13" font-weight="600" fill="#1f2328">宿主半 index.js 扩写</text>
  <text x="496" y="490" font-size="11" fill="#1f2328">systemPrompt 增卡片/mermaid 指引</text>
  <text x="496" y="506" font-size="11" fill="#57606a">visual_guide 工具不变</text>
  <line x1="120" y1="120" x2="120" y2="156" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="116,150 124,150 120,160" fill="#57606a"/>
  <line x1="200" y1="190" x2="246" y2="124" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="248,122 246,133 239,128" fill="#57606a"/>
  <line x1="200" y1="215" x2="246" y2="272" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="248,274 239,264 245,269" fill="#57606a"/>
  <line x1="200" y1="235" x2="246" y2="340" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="248,342 240,331 248,335" fill="#57606a"/>
  <line x1="120" y1="248" x2="120" y2="380" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="116,374 124,374 120,384" fill="#57606a"/>
  <text x="128" y="320" font-size="11" fill="#57606a">math / diff / patch</text>
  <line x1="338" y1="152" x2="338" y2="166" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="334,158 342,158 338,168" fill="#57606a"/>
  <text x="352" y="164" font-size="11" fill="#57606a">不认领时级联</text>
  <line x1="428" y1="126" x2="474" y2="126" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="472,122 472,130 480,126" fill="#57606a"/>
  <line x1="428" y1="198" x2="472" y2="182" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="480,180 472,187 469,179" fill="#57606a"/>
  <line x1="428" y1="274" x2="476" y2="194" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="480,192 478,203 471,198" fill="#57606a"/>
  <line x1="580" y1="196" x2="580" y2="222" stroke="#57606a" stroke-linecap="round"/>
  <polygon points="576,218 584,218 580,228" fill="#57606a"/>
  <polyline points="580,328 580,430 216,430 216,96 206,96" fill="none" stroke="#57606a" stroke-dasharray="4 4" stroke-linecap="round" stroke-linejoin="round"/>
  <polygon points="202,96 212,91 212,101" fill="#57606a"/>
  <text x="280" y="446" font-size="11" fill="#57606a">注入 [dsh-ui reply] 用户消息 → 下一轮模型输入</text>
  <text x="40" y="548" font-size="11" fill="#57606a">决策问询主通道仍是原生 ask_user_question 工具；options 卡定位为展示 + 点选回传，不替代原生问询。</text>
  <text x="40" y="566" font-size="11" fill="#57606a">回传经 session.prompt 注入，与真人输入同权、无插件专属权限闸门（本地个人插件可接受，已记入风险）。</text>
</svg>
`;

test('host shape: a title line in the body renders the ready card with that title', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: HOST_TITLE + '\n' + HOST_SVG, streaming: false });
  const cards = findAll(tree, (n) => n.props && n.props.className === 'dsv-card');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].props['data-state'], 'ready');
  const titles = findAll(tree, (n) => n.props && n.props.className === 'dsv-title');
  assert.equal(titles[0].children[0], HOST_TITLE);
  assert.equal(titles[0].props.title, HOST_TITLE);
  assert.equal(findAll(tree, (n) => n.type === 'svg' && n.props.viewBox === '0 0 720 580').length, 1);
  assert.equal(findAll(tree, (n) => n.type === 'text').length, 38);
});

test('host shape: a title line over a streaming partial body keeps the skeleton', () => {
  const tree = renderVisualFence({
    lang: 'dsh-visual',
    code: HOST_TITLE + '\n<svg viewBox="0 0 720 580"><rect x="1" y="1"',
    meta: undefined,
    streaming: true,
  });
  const skeletons = findAll(tree, (n) => n.props && n.props.className === 'dsv-skeleton');
  assert.equal(skeletons.length, 1);
  assert.equal(skeletons[0].props['aria-busy'], 'true');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-title')[0].children[0], HOST_TITLE);
});

test('a body title line outranks the info-string meta', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: '正文标题\n' + svg, meta: '信息串标题', streaming: false });
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-card')[0].props['data-state'], 'ready');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-title')[0].children[0], '正文标题');
});

test('a blank first line before the SVG is not a title', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: '\n' + svg, streaming: false });
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-card')[0].props['data-state'], 'ready');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-title')[0].children[0], 'untitled');
});

test('a title line is capped at eighty characters', () => {
  const tree = renderVisualFence({ lang: 'dsh-visual', code: 'T'.repeat(96) + '\n' + svg, streaming: false });
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-title')[0].children[0], 'T'.repeat(80));
});

test('a title line over an invalid body keeps the original code block', () => {
  const bad = '<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>';
  assert.equal(renderVisualFence({ lang: 'dsh-visual', code: '坏图\n' + bad, streaming: false }), FALLBACK);
});

/**
 * A DOM stand-in for the mermaid half: appended script tags, the keydown
 * listeners, the theme body, and a recording MutationObserver.
 */
function mermaidDom(options = {}) {
  const appended = [];
  const keydown = [];
  const observers = [];
  const body = {
    dark: options.dark === true,
    hasAttribute(name) {
      return name === 'data-ds-dark-theme' && this.dark;
    },
    style: { overflow: '' },
  };
  class MutationObserver {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe() {}
    disconnect() {}
  }
  const document = {
    body,
    documentElement: { dataset: {} },
    querySelector: () => null,
    createElement(tag) {
      return { tag, dataset: {}, src: '', onload: null, onerror: null, remove() {} };
    },
    head: {
      appendChild(tag) { appended.push(tag); },
      append(tag) { appended.push(tag); },
    },
    addEventListener(type, handler) { if (type === 'keydown') keydown.push(handler); },
    removeEventListener(type, handler) {
      if (type === 'keydown') {
        const at = keydown.indexOf(handler);
        if (at >= 0) keydown.splice(at, 1);
      }
    },
  };
  const matchMedia = () => ({ matches: options.mediaDark === true, addEventListener() {}, removeEventListener() {} });
  const scripts = () => appended.filter((tag) => tag.tag === 'script');
  return { document, matchMedia, MutationObserver, body, observers, keydown, scripts };
}

/** The mermaid engine stand-in: records initialize and render calls. */
function mermaidEngineStandIn(options = {}) {
  const calls = { initialize: [], render: [] };
  return {
    calls,
    engine: {
      initialize(config) { calls.initialize.push(config); },
      render(id, code) {
        calls.render.push({ id, code });
        if (options.failRender === true) return Promise.reject(new Error('diagram syntax is broken'));
        return Promise.resolve({ svg: '<svg viewBox="0 0 120 40">m</svg>' });
      },
    },
  };
}

const MERMAID_CODE = 'flowchart TD\n  A --> B\n  B --> C';
const MERMAID_SVG = '<svg viewBox="0 0 120 40">m</svg>';
const settle = () => new Promise((resolve) => setImmediate(resolve));

function loadMermaid(options = {}) {
  const dom = options.dom === undefined ? mermaidDom(options.domOptions || {}) : options.dom;
  const loaded = loadPlugin({
    document: dom.document,
    matchMedia: dom.matchMedia,
    MutationObserver: dom.MutationObserver,
    getComputedStyle: options.getComputedStyle,
  });
  const element = loaded.React.createElement(loaded.mermaidFence, Object.assign({
    lang: 'mermaid',
    code: options.code === undefined ? MERMAID_CODE : options.code,
    streaming: options.streaming === true,
    meta: options.meta,
    children: FALLBACK,
  }, options.props || {}));
  return {
    dom,
    element,
    React: loaded.React,
    window: loaded.sandboxWindow,
    render: () => render(element),
  };
}

test('registers the mermaid fence layer under its key', () => {
  const { mermaidFenceOptions, plugin } = loadPlugin();
  assert.equal(mermaidFenceOptions.id, 'dsh-visualizer/fence/mermaid');
  assert.equal(mermaidFenceOptions.key, 'mermaid');
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale', 'sessions']);
});

test('registers the mermaid locale keys in both dictionaries', () => {
  const { dictionaries } = loadPlugin();
  const visualizer = dictionaries.filter((entry) => entry.namespace === 'dsh-visualizer');
  const { zh, en } = visualizer[0].dict;
  for (const key of ['mermaidOffline', 'mermaidPreview', 'mermaidFullscreen', 'mermaidSource', 'mermaidClose']) {
    assert.equal(typeof zh[key], 'string', key);
    assert.equal(typeof en[key], 'string', key);
  }
  assert.equal(zh.mermaidOffline, '图表渲染需要联网，当前显示源码');
  assert.equal(zh.mermaidPreview, '预览');
  assert.equal(zh.mermaidFullscreen, '全屏');
  assert.equal(zh.mermaidSource, '源码');
  assert.equal(en.mermaidOffline, 'Rendering this diagram requires a network connection; the source is shown');
  assert.equal(en.mermaidPreview, 'Preview');
});

test('a streaming mermaid fence shows the preparing skeleton', () => {
  const mermaid = loadMermaid({ streaming: true, code: 'flowchart TD\n  A -->' });
  const tree = mermaid.render();
  const skeletons = findAll(tree, (n) => n.props && n.props.className === 'dsm-skeleton');
  assert.equal(skeletons.length, 1);
  assert.equal(skeletons[0].props['aria-busy'], true);
  const loading = findAll(tree, (n) => n.props && n.props.className === 'dsm-loading');
  assert.equal(loading[0].children[0], 'drawing');
});

test('an empty settled mermaid fence keeps the original block', () => {
  assert.equal(loadMermaid({ code: '' }).render(), FALLBACK);
  assert.equal(loadMermaid({ code: '   \n  ' }).render(), FALLBACK);
});

test('a settled mermaid fence renders the card through the engine', async () => {
  const mermaid = loadMermaid({ meta: '发布流程' });
  let tree = mermaid.render();
  let cards = findAll(tree, (n) => n.props && n.props.className === 'dsm-card');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].props['data-state'], 'loading');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-skeleton').length, 1);
  assert.equal(mermaid.dom.scripts().length, 1);
  assert.equal(mermaid.dom.scripts()[0].src, 'https://registry.npmmirror.com/mermaid/11.4.1/files/dist/mermaid.min.js');
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  tree = mermaid.render();
  cards = findAll(tree, (n) => n.props && n.props.className === 'dsm-card');
  assert.equal(cards[0].props['data-state'], 'ready');
  const titles = findAll(tree, (n) => n.props && n.props.className === 'dsm-title');
  assert.equal(titles[0].children[0], '发布流程');
  const diagrams = findAll(tree, (n) => n.props && n.props.className === 'dsm-diagram');
  assert.equal(diagrams.length, 1);
  assert.equal(diagrams[0].props.dangerouslySetInnerHTML.__html, MERMAID_SVG);
  assert.deepEqual(plain(standIn.calls.initialize), [{ startOnLoad: false, securityLevel: 'strict', theme: 'default' }]);
  assert.deepEqual(standIn.calls.render.map((call) => call.code), [MERMAID_CODE]);
  assert.match(standIn.calls.render[0].id, /^dsh-mermaid-\d+$/);
});

test('the title falls back to untitled without meta', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  const titles = findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-title');
  assert.equal(titles[0].children[0], 'untitled');
});

test('walks the CDN chain when a source fails', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  assert.equal(mermaid.dom.scripts().length, 1);
  mermaid.dom.scripts()[0].onerror();
  await settle();
  assert.equal(mermaid.dom.scripts().length, 2);
  assert.equal(mermaid.dom.scripts()[1].src, 'https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js');
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[1].onload();
  await settle();
  const cards = findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-card');
  assert.equal(cards[0].props['data-state'], 'ready');
});

test('two cards share one engine load', () => {
  const dom = mermaidDom();
  const loaded = loadPlugin({ document: dom.document, matchMedia: dom.matchMedia, MutationObserver: dom.MutationObserver });
  render(loaded.React.createElement(loaded.mermaidFence, { lang: 'mermaid', code: MERMAID_CODE, streaming: false, children: FALLBACK }));
  render(loaded.React.createElement(loaded.mermaidFence, { lang: 'mermaid', code: 'flowchart TD\n  X --> Y', streaming: false, children: FALLBACK }));
  assert.equal(dom.scripts().length, 1);
});

test('a load failure degrades to the source with the offline notice', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  mermaid.dom.scripts()[0].onerror();
  await settle();
  mermaid.dom.scripts()[1].onerror();
  await settle();
  mermaid.dom.scripts()[2].onerror();
  await settle();
  assert.equal(mermaid.dom.scripts().length, 3);
  assert.equal(mermaid.dom.scripts()[2].src, 'https://unpkg.com/mermaid@11.4.1/dist/mermaid.min.js');
  const tree = mermaid.render();
  const cards = findAll(tree, (n) => n.props && n.props.className === 'dsm-card');
  assert.equal(cards[0].props['data-state'], 'offline');
  const notices = findAll(tree, (n) => n.props && n.props.className === 'dsm-notice');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].children[0], 'mermaidOffline');
  const source = findAll(tree, (n) => n.props && n.props.className === 'dsm-source');
  assert.equal(source[0].children[0], MERMAID_CODE);
  const retry = findAll(tree, (n) => n.props && n.props.className === 'dsm-retry');
  assert.equal(retry[0].children[0], 'mermaidPreview');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-tools').length, 0);
});

test('the preview button retries the load and recovers', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  mermaid.dom.scripts()[0].onerror();
  await settle();
  mermaid.dom.scripts()[1].onerror();
  await settle();
  mermaid.dom.scripts()[2].onerror();
  await settle();
  const retry = findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-retry')[0];
  retry.props.onClick();
  // The retry runs in the effect, so its loading state lands one render pass later.
  mermaid.render();
  const loading = mermaid.render();
  assert.equal(findAll(loading, (n) => n.props && n.props.className === 'dsm-card')[0].props['data-state'], 'loading');
  assert.equal(mermaid.dom.scripts().length, 4);
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[3].onload();
  await settle();
  const cards = findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-card');
  assert.equal(cards[0].props['data-state'], 'ready');
  assert.equal(findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-diagram').length, 1);
});

test('a render error propagates to the error boundary', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  const standIn = mermaidEngineStandIn({ failRender: true });
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  assert.throws(() => mermaid.render(), /diagram syntax is broken/);
});

test('follows the dark theme from the body attribute', async () => {
  const mermaid = loadMermaid({ domOptions: { dark: true } });
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  mermaid.render();
  assert.deepEqual(plain(standIn.calls.initialize), [{ startOnLoad: false, securityLevel: 'strict', theme: 'dark' }]);
});

test('theme detection falls back to the root color scheme', async () => {
  const mermaid = loadMermaid({ getComputedStyle: () => ({ colorScheme: 'dark' }) });
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  mermaid.render();
  assert.deepEqual(standIn.calls.initialize.map((config) => config.theme), ['dark']);
});

test('theme detection falls back to the system scheme', async () => {
  const mermaid = loadMermaid({ domOptions: { mediaDark: true } });
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  mermaid.render();
  assert.deepEqual(standIn.calls.initialize.map((config) => config.theme), ['dark']);
});

test('a theme flip re-renders the diagram with the new theme', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  mermaid.render();
  assert.deepEqual(standIn.calls.initialize.map((config) => config.theme), ['default']);
  assert.equal(standIn.calls.render.length, 1);
  mermaid.dom.body.dark = true;
  mermaid.dom.observers[0].callback();
  mermaid.render();
  await settle();
  const cards = findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-card');
  assert.equal(cards[0].props['data-state'], 'ready');
  assert.deepEqual(standIn.calls.initialize.map((config) => config.theme), ['default', 'dark']);
  assert.equal(standIn.calls.render.length, 2);
  assert.notEqual(standIn.calls.render[1].id, standIn.calls.render[0].id);
});

test('the source toggle switches between diagram and source views', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  let tree = mermaid.render();
  const tools = findAll(tree, (n) => n.props && n.props.className === 'dsm-tool');
  assert.equal(tools.length, 2);
  assert.equal(tools[0].children[0], 'mermaidSource');
  assert.equal(tools[1].children[0], 'mermaidFullscreen');
  assert.equal(tools[0].props['aria-pressed'], false);
  tools[0].props.onClick();
  tree = mermaid.render();
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-source').length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-source')[0].children[0], MERMAID_CODE);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-diagram').length, 0);
  const pressed = findAll(tree, (n) => n.props && n.props.className === 'dsm-tool')[0];
  assert.equal(pressed.props['aria-pressed'], true);
  pressed.props.onClick();
  tree = mermaid.render();
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-diagram').length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-source').length, 0);
});

test('the fullscreen button opens and closes the fixed layer', async () => {
  const mermaid = loadMermaid({ meta: '发布流程' });
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  let tree = mermaid.render();
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-overlay').length, 0);
  const fullscreen = findAll(tree, (n) => n.props && n.props.className === 'dsm-tool')[1];
  fullscreen.props.onClick();
  tree = mermaid.render();
  const overlays = findAll(tree, (n) => n.props && n.props.className === 'dsm-overlay');
  assert.equal(overlays.length, 1);
  assert.equal(overlays[0].props.role, 'dialog');
  assert.equal(overlays[0].props['aria-modal'], 'true');
  assert.equal(overlays[0].props['aria-label'], '发布流程');
  assert.equal(mermaid.dom.body.style.overflow, 'hidden');
  const stages = findAll(tree, (n) => n.props && n.props.className === 'dsm-overlay-stage');
  assert.equal(stages[0].props.dangerouslySetInnerHTML.__html, MERMAID_SVG);
  const close = findAll(tree, (n) => n.props && n.props.className === 'dsm-overlay-close')[0];
  assert.equal(close.props['aria-label'], 'mermaidClose');
  close.props.onClick();
  tree = mermaid.render();
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-overlay').length, 0);
});

test('Escape closes the fullscreen layer and other keys do not', async () => {
  const mermaid = loadMermaid();
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  let tree = mermaid.render();
  findAll(tree, (n) => n.props && n.props.className === 'dsm-tool')[1].props.onClick();
  mermaid.render();
  assert.equal(mermaid.dom.keydown.length, 1);
  mermaid.dom.keydown[0]({ key: 'Enter' });
  assert.equal(findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-overlay').length, 1);
  mermaid.dom.keydown[0]({ key: 'Escape' });
  tree = mermaid.render();
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-overlay').length, 0);
});

test('host shape: a mermaid title line is lifted off before the engine parses', async () => {
  const mermaid = loadMermaid({ code: '发布流程\n' + MERMAID_CODE, meta: undefined });
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  const tree = mermaid.render();
  const cards = findAll(tree, (n) => n.props && n.props.className === 'dsm-card');
  assert.equal(cards[0].props['data-state'], 'ready');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-title')[0].children[0], '发布流程');
  assert.deepEqual(standIn.calls.render.map((call) => call.code), [MERMAID_CODE]);
});

test('a mermaid body title outranks the info-string meta', async () => {
  const mermaid = loadMermaid({ code: '正文标题\n' + MERMAID_CODE, meta: '信息串标题' });
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  const tree = mermaid.render();
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-title')[0].children[0], '正文标题');
  assert.deepEqual(standIn.calls.render.map((call) => call.code), [MERMAID_CODE]);
});

test('the guard keeps a diagram type declaration inside the code', async () => {
  const mermaid = loadMermaid({ code: MERMAID_CODE });
  mermaid.render();
  const standIn = mermaidEngineStandIn();
  mermaid.window.mermaid = standIn.engine;
  mermaid.dom.scripts()[0].onload();
  await settle();
  const tree = mermaid.render();
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsm-title')[0].children[0], 'untitled');
  assert.deepEqual(standIn.calls.render.map((call) => call.code), [MERMAID_CODE]);
  findAll(tree, (n) => n.props && n.props.className === 'dsm-tool')[0].props.onClick();
  assert.equal(findAll(mermaid.render(), (n) => n.props && n.props.className === 'dsm-source')[0].children[0], MERMAID_CODE);
});

test('the guard covers every mermaid diagram type word', async () => {
  const firstLines = [
    'graph TD',
    'flowchart TD',
    'flowchart-elk TD',
    'sequenceDiagram',
    'classDiagram',
    'classDiagram-v2',
    'stateDiagram',
    'stateDiagram-v2',
    'erDiagram',
    'gantt',
    'pie title Pets adopted',
    'mindmap',
    'timeline',
    'gitGraph',
    'journey',
    'quadrantChart',
    'xychart-beta',
    'requirementDiagram',
    'requirement',
    'C4Context',
    'C4Container',
    'C4Component',
    'C4Dynamic',
    'C4Deployment',
    'block-beta',
    'architecture-beta',
    'sankey-beta',
    'packet-beta',
    'kanban',
    'info',
    '---',
    '%%{init: {"theme":"dark"}}%%',
  ];
  for (const firstLine of firstLines) {
    const code = firstLine + '\n  A --> B';
    const mermaid = loadMermaid({ code });
    mermaid.render();
    const standIn = mermaidEngineStandIn();
    mermaid.window.mermaid = standIn.engine;
    mermaid.dom.scripts()[0].onload();
    await settle();
    assert.deepEqual(standIn.calls.render.map((call) => call.code), [code], firstLine);
  }
});

test('a settled mermaid body of only a title line keeps the original block', () => {
  assert.equal(loadMermaid({ code: '只有标题' }).render(), FALLBACK);
  assert.equal(loadMermaid({ code: '只有标题\n' }).render(), FALLBACK);
});


// ----------------------------------------------------------------------
// genui dialect rendering
// ----------------------------------------------------------------------

const GENUI_REPORT = JSON.stringify({
  title: '周报生成器',
  items: [
    { type: 'stat', label: '本周产出', value: '8 份', delta: '+2' },
    { type: 'stat', label: '覆盖项目', value: '5 个' },
    { type: 'progress', label: '本周目标（10 份）', percent: 80 },
    { type: 'chart', kind: 'line', data: [
      { label: '一', value: 1 }, { label: '二', value: 2 }, { label: '三', value: 0 },
      { label: '四', value: 3 }, { label: '五', value: 2 },
    ] },
    { type: 'table', columns: ['周', '任务', '状态'], rows: [
      ['W45', '周报', '已生成'],
      ['W46', '月报', '进行中'],
      ['W47', '季报', '待办'],
    ] },
    { type: 'keyvalue', pairs: [{ key: '生成模型', value: 'glm-4.7' }, { key: '平均耗时', value: '38s' }] },
    { type: 'button', label: '立即生成' },
  ],
});

const GENUI_EXPLAINER = JSON.stringify([
  { type: 'text', content: '**genui** 是一套移动端 JSON 界面方言：根节点没有 type，用 items 数组装组件。' },
  { type: 'card', title: '组件名映射', items: [
    { type: 'list', items: [
      { title: 'stat → metric', desc: '标题 + 数值 + 环比' },
      { title: 'card → stack', desc: '分组容器' },
      { title: 'chart.data → categories+series', desc: 'label/value 数组' },
    ] },
  ] },
  { type: 'steps', current: 1, steps: [
    { title: '识别方言', desc: '根无 type + items 数组' },
    { title: '映射组件', desc: '转成插件视图 v2' },
    { title: '降级占位', desc: '画不了的显示源码' },
  ] },
  { type: 'image', src: 'https://example.com/diagram.png', alt: '示意图' },
  { type: 'echart', option: {} },
  { type: 'copy', code: 'dsh-ui vs genui：两种围栏，一套渲染' },
]);

test('the three dsh-ui fence shapes split between the card and chart layers', () => {
  // A dsh-ui component body renders as a dsh-ui card.
  const card = renderCard(JSON.stringify({ type: 'metric', label: 'QPS', value: 12 }));
  assert.equal(findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-stack').length, 1);
  // A plain chart body falls through the card layer to the chart layer.
  const chart = renderCard(CHART_JSON);
  assert.equal(chart.tree, FALLBACK);
  // A genui body renders as a mapped dialect card.
  const dialect = renderCard(JSON.stringify({ type: 'stat', label: 'QPS', value: 12 }));
  assert.equal(findAll(dialect.tree, (n) => n.props && n.props.className === 'dsvc-stack').length, 1);
  assert.equal(findAll(dialect.tree, (n) => n.props && n.props.className === 'dsvc-metric-val')[0].children[0], '12');
});

test('renders the genui report sample across the mapped components', () => {
  const { tree } = renderCard(GENUI_REPORT);
  const figures = findAll(tree, (n) => n.props && n.props.className === 'dsv-cards');
  assert.equal(figures.length, 1);
  assert.equal(figures[0].props['data-state'], 'ok');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-cards-title')[0].children[0], '周报生成器');

  const values = findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric-val');
  assert.equal(values.length, 2);
  // The string values split into number and unit like any dsh-ui metric.
  assert.equal(values[0].children[0], '8');
  assert.equal(values[1].children[0], '5');
  const units = findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric-unit');
  assert.deepEqual(units.map((unit) => unit.children[0]), ['份', '个']);
  const captions = findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric-cap');
  assert.equal(captions.length, 1);
  assert.equal(captions[0].children[0], '+2');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-metric dsvc-tone-good').length, 1);

  const bar = findAll(tree, (n) => n.props && n.props.className === 'dsvc-progress-bar')[0];
  assert.equal(bar.props.role, 'progressbar');
  assert.equal(bar.props['aria-valuenow'], 80);
  assert.equal(bar.children[0].props.style.width, '80%');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-progress-lb')[0].children[0], '本周目标（10 份）');

  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-chart').length, 1);

  const cells = findAll(tree, (n) => n.type === 'td');
  assert.equal(cells.length, 9);
  assert.equal(cells[4].children[0], '月报');
  const headers = findAll(tree, (n) => n.type === 'th');
  assert.equal(headers.length, 3);

  const kvRows = findAll(tree, (n) => n.props && n.props.className === 'dsvc-kv-row');
  assert.equal(kvRows.length, 2);
  assert.equal(kvRows[0].children[0].children[0], '生成模型');
  assert.equal(kvRows[0].children[1].children[0], 'glm-4.7');

  const tags = findAll(tree, (n) => n.props && n.props.className === 'dsvc-inttag');
  assert.equal(tags.length, 1);
  assert.equal(tags[0].children[0], 'cardInteractive');
});

test('renders the genui explainer sample with its fallbacks', () => {
  const { tree } = renderCard(GENUI_EXPLAINER);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsv-cards').length, 1);
  assert.equal(findAll(tree, (n) => n.type === 'b')[0].children[0], 'genui');

  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-group-tt')[0].children[0], '组件名映射');
  const listRows = findAll(tree, (n) => n.props && n.props.className === 'dsvc-list-li');
  assert.equal(listRows.length, 3);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-list-ds')[0].children[0], '标题 + 数值 + 环比');

  const steps = findAll(tree, (n) => n.props && n.props.className === 'dsvc-step');
  assert.equal(steps.length, 3);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-step-g done').length, 1);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-step-g current').length, 1);

  // The external image and the echart option degrade to source code blocks.
  const chips = findAll(tree, (n) => n.props && n.props.className === 'dsvc-code-lg');
  assert.deepEqual(chips.map((chip) => chip.children[0]), ['json', 'json', 'text']);
  const pres = findAll(tree, (n) => n.props && n.props.className === 'dsvc-code-pre');
  assert.match(pres[0].children[0], /example.com\/diagram.png/);
  assert.equal(pres[2].children[0], 'dsh-ui vs genui：两种围栏，一套渲染');
});

test('dialect tabs switch panes on click', () => {
  const code = JSON.stringify({
    items: [{
      type: 'tabs',
      tabs: [
        { label: '概览', items: [{ type: 'text', content: '第一个' }] },
        { label: '详情', items: [{ type: 'text', content: '第二个' }] },
      ],
    }],
  });
  const card = renderCard(code);
  const tabClass = (n) => n.props && n.props.role === 'tab';
  const tabs = findAll(card.tree, tabClass);
  assert.equal(tabs.length, 2);
  assert.equal(tabs[0].props['aria-selected'], true);
  assert.equal(tabs[1].props['aria-selected'], false);
  assert.equal(findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-tab-pane').length, 1);

  tabs[1].props.onClick();
  const after = card.rerender();
  const tabsAfter = findAll(after, tabClass);
  assert.equal(tabsAfter[0].props['aria-selected'], false);
  assert.equal(tabsAfter[1].props['aria-selected'], true);
  assert.equal(findAll(after, (n) => n.type === 'b' || (n.props && n.props.className === 'dsvc-text')).length, 1);
  const pane = findAll(after, (n) => n.props && n.props.className === 'dsvc-tab-pane')[0];
  assert.ok(JSON.stringify(pane).indexOf('第二个') !== -1);
});

test('a dialect accordion opens one section and collapses on click', () => {
  const code = JSON.stringify({
    items: [{
      type: 'accordion',
      items: [
        { title: '问题一', items: [{ type: 'text', content: '答案一' }] },
        { title: '问题二', items: [{ type: 'text', content: '答案二' }] },
      ],
    }],
  });
  const card = renderCard(code);
  const heads = findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-acc-h');
  assert.equal(heads.length, 2);
  assert.equal(heads[0].props['aria-expanded'], true);
  assert.equal(heads[1].props['aria-expanded'], false);
  assert.equal(findAll(card.tree, (n) => n.props && n.props.className === 'dsvc-acc-b').length, 1);

  heads[0].props.onClick();
  const collapsed = card.rerender();
  assert.equal(findAll(collapsed, (n) => n.props && n.props.className === 'dsvc-acc-b').length, 0);

  const headsAfter = findAll(collapsed, (n) => n.props && n.props.className === 'dsvc-acc-h');
  headsAfter[1].props.onClick();
  const second = card.rerender();
  assert.equal(findAll(second, (n) => n.props && n.props.className === 'dsvc-acc-b').length, 1);
  assert.ok(JSON.stringify(second).indexOf('答案二') !== -1);
});

test('a ring progress and a diff block render their shapes', () => {
  const code = JSON.stringify({
    items: [
      { type: 'progress', percent: 30, variant: 'ring', valueLabel: '3/10' },
      { type: 'diff', code: '@@ -1 +1 @@\n-old\n+new' },
    ],
  });
  const { tree } = renderCard(code);
  const ring = findAll(tree, (n) => n.props && n.props.role === 'img')[0];
  assert.match(ring.props['aria-label'], /30%/);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-progress-val')[0].children[0], '3/10');

  const lines = findAll(tree, (n) => n.props && typeof n.props.className === 'string'
    && n.props.className.indexOf('dsvc-code-line') === 0);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].props.className, 'dsvc-code-line hunk');
  assert.equal(lines[1].props.className, 'dsvc-code-line del');
  assert.equal(lines[2].props.className, 'dsvc-code-line add');
});

test('inline dialect images draw, external ones degrade', () => {
  const code = JSON.stringify({
    items: [
      { type: 'image', src: 'data:image/png;base64,AAAA', alt: '一张图' },
      { type: 'image-group', items: [
        'data:image/png;base64,BBBB',
        { src: 'data:image/jpeg;base64,CCCC' },
      ] },
    ],
  });
  const { tree } = renderCard(code);
  const images = findAll(tree, (n) => n.type === 'img');
  assert.equal(images.length, 3);
  assert.equal(images[0].props.src, 'data:image/png;base64,AAAA');
  assert.equal(images[0].props.alt, '一张图');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-gallery-img').length, 2);
});

test('badges, tags, and avatars render their chips', () => {
  const code = JSON.stringify({
    items: [
      { type: 'badge', label: '新', tone: 'success' },
      { type: 'arrow', dir: 'down' },
      { type: 'avatar', name: '张三', color: '#0a7' },
    ],
  });
  const { tree } = renderCard(code);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-badge dsvc-badge-good')[0].children[0], '新');
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-tag')[0].children[0], '↓');
  const avatar = findAll(tree, (n) => n.props && n.props.className === 'dsvc-avatar')[0];
  assert.equal(avatar.children[0], '张');
  assert.equal(avatar.props.style.background, '#0a7');
});

test('a dialect carousel renders its items side by side', () => {
  const code = JSON.stringify({
    items: [{
      type: 'carousel',
      items: [
        { type: 'card', title: '一', items: [{ type: 'text', content: 'a' }] },
        { type: 'card', title: '二', items: [{ type: 'text', content: 'b' }] },
      ],
    }],
  });
  const { tree } = renderCard(code);
  assert.equal(findAll(tree, (n) => n.props && n.props.className === 'dsvc-carousel-item').length, 2);
  const groups = findAll(tree, (n) => n.props && n.props.className === 'dsvc-group-tt');
  assert.deepEqual(groups.map((group) => group.children[0]), ['一', '二']);
});

test('a streaming dialect body shows the skeleton and settles later', () => {
  const partial = '{"title":"周报","items":[{"type":"stat","label';
  const streaming = renderCard(partial, { streaming: true });
  assert.equal(findAll(streaming.tree, (n) => n.props && n.props.className === 'dsv-cards-skeleton').length, 1);
  const settled = renderCard(partial);
  const source = findAll(settled.tree, (n) => n.props && n.props.className === 'dsv-cards-source')[0];
  assert.equal(source.children[0], partial);
});

test('consecutive interactive widgets aggregate into one tag', () => {
  const code = JSON.stringify({
    items: [
      { type: 'input', label: '姓名' },
      { type: 'checkbox', label: '记住' },
      { type: 'switch' },
      { type: 'submit', label: '提交' },
    ],
  });
  const { tree } = renderCard(code);
  const tags = findAll(tree, (n) => n.props && n.props.className === 'dsvc-inttag');
  assert.equal(tags.length, 1);
  assert.equal(tags[0].children[0], 'cardInteractive');
});
