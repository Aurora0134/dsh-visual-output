import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { TextEncoder } from 'node:util';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function loadPlugin() {
  let registration;
  const registrations = [];
  const sandbox = {
    window: { __ModuleLoader__: { load(options) { registration = options; } } },
    console: { info() {}, error() {}, warn() {} },
    TextEncoder,
  };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  assert.equal(registration.id, 'dsh-visualizer');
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
  };
  React.Component.prototype.isReactComponent = {};
  const plugin = registration.factory((name) => {
    if (name === 'react') return React;
    throw new Error('unexpected module ' + name);
  });
  const ctx = {
    effect(fn) { return fn(); },
    locale: {
      register() { return function () {}; },
      bind() { return (key) => key; },
    },
    slots: {
      inject(_key, callback) { return callback(); },
      register(options, component) { registrations.push({ options, component }); return function () {}; },
    },
  };
  plugin.apply(ctx);
  const bySlot = (name, key) => registrations.find((entry) => entry.options.name === name && entry.options.key === key);
  const toolview = bySlot('tool.call.toolview', 'show_visual');
  const fence = bySlot('conversation.chat.markdown.fence', 'dsh-ui');
  const visualFence = bySlot('conversation.chat.markdown.fence', 'dsh-visual');
  assert.equal(typeof toolview, 'object');
  assert.equal(typeof fence, 'object');
  assert.equal(typeof visualFence, 'object');
  return {
    toolview: toolview.component,
    fence: fence.component,
    fenceOptions: fence.options,
    visualFence: visualFence.component,
    visualFenceOptions: visualFence.options,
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
    return render(node.type(props));
  }
  const props = Object.assign({}, node.props);
  delete props.children;
  const children = (node.props.children || []).map(render);
  return { type: node.type, props, children };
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

test('registers the chart fence layer under the dsh-ui key', () => {
  const { fenceOptions } = loadPlugin();
  assert.equal(fenceOptions.id, 'dsh-visualizer/fence/dsh-ui');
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
