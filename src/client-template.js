/**
 * Browser half of dsh-visualizer: the inline card shown where a show_visual
 * call appears, and the chart drawn from a dsh-ui Markdown fence.
 *
 * Host contract this file depends on:
 *  - window.__ModuleLoader__.load({ id, factory }); id equals the package name.
 *  - ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(...))
 *    with key: 'show_visual' replaces the generic row for that wire tool name;
 *    the tool is retired, but this row still renders conversations recorded
 *    before the dsh-visual fence existed.
 *  - ctx.slots.inject('conversation.chat.markdown.fence', ...) with key
 *    'dsh-ui' receives { code, streaming, children }; a body that is not
 *    exactly one chart object returns children untouched.
 *  - The same fence slot with key 'dsh-visual' receives { code, streaming,
 *    meta, children }; a body that is one complete SVG document renders as a
 *    VisualCard at the fence position, an unparsed streaming body shows the
 *    preparing skeleton, and a settled invalid body returns children
 *    untouched. meta, when the host passes it, is the fence's title.
 *  - Owner props: phase, block.time, block.isError, block.args.text(key),
 *    block.args.value(key), block.args.complete(key), block.args.stringLength(key).
 *  - ctx.locale.register / bind, ctx.effect.
 *
 * The SVG is parsed and re-validated here, not trusted from the Host: the tool
 * arguments are persisted with the conversation, so a Host bug or an old
 * payload must not be able to reach innerHTML. Every node becomes a React
 * element; no dangerouslySetInnerHTML and no DOMParser anywhere in this file.
 */
window.__ModuleLoader__.load({
  id: 'dsh-visualizer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /*__NORMALIZE__*/

    /*__CHART__*/

    const NS = 'dsh-visualizer';
    const SLOT = 'tool.call.toolview';
    const TOOL = 'show_visual';
    const FENCE = 'conversation.chat.markdown.fence';
    const FENCE_KEY = 'dsh-ui';
    const VISUAL_FENCE_KEY = 'dsh-visual';
    const CHART_COLORS = ['#4f83f2', '#23b5a5', '#e0a63f', '#dd5c5c', '#8f7ce6', '#38a8e0'];
    const TAGS = {
      svg: 'svg',
      g: 'g',
      path: 'path',
      rect: 'rect',
      circle: 'circle',
      ellipse: 'ellipse',
      line: 'line',
      polyline: 'polyline',
      polygon: 'polygon',
      text: 'text',
      tspan: 'tspan',
      defs: 'defs',
      linearGradient: 'linearGradient',
      radialGradient: 'radialGradient',
      stop: 'stop',
    };

    const zh = {
      untitled: '可视化',
      badge: 'SVG',
      drawing: '正在绘图…',
      progress: '已接收',
      failed: '这张图没有渲染',
      failedHint: '模型可以修改 SVG 后重试。',
      noPayload: '没有收到 SVG 内容。',
      notRendered: '这张图未被接受，因此没有显示。',
      boundary: '这张图无法显示。',
    };
    const en = {
      untitled: 'Visual',
      badge: 'SVG',
      drawing: 'Drawing…',
      progress: 'Received',
      failed: 'This visual did not render',
      failedHint: 'The model can fix the SVG and try again.',
      noPayload: 'No SVG payload was received.',
      notRendered: 'This visual was rejected, so it was not shown.',
      boundary: 'This visual could not be displayed.',
    };

    const CSS = [
      '.dsv-card{display:flex;flex-direction:column;margin:6px 0;border:.5px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}',
      '.dsv-head{display:flex;align-items:center;gap:8px;padding:10px 12px 0;color:var(--dsw-alias-label-primary);',
      'font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px}',
      '.dsv-mark{flex:none;display:inline-flex;color:var(--dsw-alias-label-caption)}',
      '.dsv-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.dsv-kind{flex:none;margin-left:auto;color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px;',
      'letter-spacing:.02em}',
      '.dsv-canvas{margin:8px 12px 0;padding:8px;background:#fff;border:.5px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);overflow:hidden}',
      '.dsv-svg{display:block;width:100%;height:auto;font-family:inherit}',
      '.dsv-caption{padding:8px 12px 10px;color:var(--dsw-alias-label-caption);font-size:12px;line-height:18px;',
      'overflow-wrap:anywhere}',
      '.dsv-skeleton{position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:8px;',
      'min-height:180px;padding:16px;background:#fff;border-radius:inherit;overflow:hidden}',
      '.dsv-skeleton::before{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 20%,',
      'rgba(31,35,40,.055) 45%,transparent 70%);animation:dsv-sweep 1.5s ease-in-out infinite}',
      '.dsv-skel-line{height:10px;border-radius:5px;background:#eef1f4}',
      '.dsv-skel-line[data-w="80"]{width:80%}.dsv-skel-line[data-w="55"]{width:55%}.dsv-skel-line[data-w="35"]{width:35%}',
      '.dsv-loading{position:relative;color:#57606a;font-size:12px;line-height:18px}',
      '.dsv-progress{position:relative;color:#8b949e;font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}',
      '@keyframes dsv-sweep{0%{transform:translateX(-100%)}100%{transform:translateX(100%)}}',
      '@media (prefers-reduced-motion:reduce){.dsv-skeleton::before{animation:none}}',
      '.dsv-error{display:flex;flex-direction:column;gap:2px;margin:8px 12px 10px;padding:10px 12px;',
      'border:.5px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-md,8px);',
      'background:color-mix(in oklab,var(--dsw-alias-state-error-primary) 7%,transparent)}',
      '.dsv-error-title{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:600}',
      '.dsv-error-body{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
      '.dsv-error-hint{color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}',
      '.dsv-chart{display:flex;flex-direction:column;margin:6px 0;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}',
      '.dsv-chart-title{padding:10px 12px 0;color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsv-chart-head{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;padding:8px 12px 0}',
      '.dsv-ct-key{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsv-ct-swatch{flex:none;width:10px;height:10px;border-radius:3px}',
      '.dsv-ct-swatch-line{width:12px;height:3px;border-radius:2px}',
      '.dsv-ct-unit{margin-left:auto;color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}',
      '.dsv-chart-body{margin:8px 12px 0;padding:8px}',
      '.dsv-chart-plot{position:relative}',
      '.dsv-chart-svg{display:block;width:100%;height:auto;font-family:inherit}',
      '.dsv-ct-grid{stroke:var(--dsw-alias-border-l1)}',
      '.dsv-ct-axis{stroke:var(--dsw-alias-border-l2)}',
      '.dsv-ct-tick{font-size:11px;fill:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-cat{font-size:11px;fill:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-val{font-size:11px;fill:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-hot{position:absolute;appearance:none;background:transparent;border:0;padding:0;margin:0;font:inherit;color:inherit;cursor:default;border-radius:4px}',
      '.dsv-ct-hot:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dsv-ct-tip{position:absolute;left:50%;bottom:calc(100% + 6px);transform:translateX(-50%);display:none;flex-direction:column;gap:1px;padding:6px 10px;background:var(--dsw-alias-bg-overlay);border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;white-space:nowrap;pointer-events:none;box-shadow:0 4px 16px rgba(9,12,20,.14)}',
      '.dsv-ct-hot:hover .dsv-ct-tip,.dsv-ct-hot:focus-visible .dsv-ct-tip{display:flex}',
      '.dsv-ct-hot[data-side="start"] .dsv-ct-tip{left:0;transform:none}',
      '.dsv-ct-hot[data-side="end"] .dsv-ct-tip{left:auto;right:0;transform:none}',
      '.dsv-ct-tip-cat{font-weight:600}',
      '.dsv-ct-tip-line{color:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-slice{stroke:var(--dsw-alias-bg-layer-1);stroke-width:1;outline:none}',
      '.dsv-ct-slice:hover{opacity:.85}',
      '.dsv-ct-slice:focus-visible{stroke:var(--dsw-alias-label-primary);stroke-width:2}',
      '.dsv-ct-donut{display:flex;align-items:center;gap:16px}',
      '.dsv-ct-donut-svg{flex:none;width:180px;max-width:44%;height:auto}',
      '.dsv-ct-donut-legend{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1}',
      '.dsv-ct-drow{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-dname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsv-ct-dval{margin-left:auto;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.dsv-chart-skeleton{min-height:220px;background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-md,8px)}',
    ].join('');

    /** Read one string argument; a streaming view answers a prefix and never throws. */
    function readText(args, key) {
      try {
        const value = args && typeof args.text === 'function' ? args.text(key) : undefined;
        return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
      } catch (error) {
        return null;
      }
    }

    /** Read a closed array argument; open arguments are not available by contract. */
    function readArray(args, key) {
      try {
        if (args && typeof args.complete === 'function' && !args.complete(key)) return null;
        const value = args && typeof args.value === 'function' ? args.value(key) : undefined;
        return Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim() !== '') : null;
      } catch (error) {
        return null;
      }
    }

    /** Report the lazy-reader surface once per page, and expose it for a DOM probe. */
    let probed = false;
    let probeInfo = '';
    function probeArgs(args) {
      if (probed) return probeInfo;
      probed = true;
      try {
        const keys = args ? Object.keys(args).join(',') : '';
        probeInfo = 'keys:' + keys + ' text:' + typeof (args && args.text) +
          ' value:' + typeof (args && args.value) + ' complete:' + typeof (args && args.complete) +
          ' stringLength:' + typeof (args && args.stringLength);
        console.info('[dsh-visualizer] toolview args', probeInfo);
      } catch (error) {
        probeInfo = 'keys:unreadable';
      }
      return probeInfo;
    }

    /** Byte progress in the preparing phase, when the reader exposes a length. */
    function readProgress(args) {
      try {
        const length = args && typeof args.stringLength === 'function' ? args.stringLength('svg') : undefined;
        return typeof length === 'number' && length > 0 ? Math.ceil(length / 1024) : null;
      } catch (error) {
        return null;
      }
    }

    let fallbackIds = 0;
    function useFallbackId() {
      return React.useMemo(function () {
        fallbackIds += 1;
        return 'v' + fallbackIds;
      }, []);
    }
    const useId = typeof React.useId === 'function' ? React.useId : useFallbackId;

    function renderNode(node, key) {
      if (node.type === 'text') return node.value;
      const props = { key: key };
      for (const name of Object.keys(node.attrs)) props[name] = node.attrs[name];
      const children = node.children.map((child, index) => renderNode(child, key + '-' + index));
      return children.length === 0 ? h(TAGS[node.name], props) : h(TAGS[node.name], props, children);
    }

    function renderSvg(root, title, ratio) {
      const props = {
        viewBox: root.attrs.viewBox,
        role: 'img',
        'aria-label': title,
        preserveAspectRatio: 'xMidYMid meet',
        className: 'dsv-svg',
        style: { display: 'block', width: '100%', height: 'auto', aspectRatio: ratio },
      };
      for (const name of Object.keys(root.attrs)) {
        if (name === 'viewBox' || name === 'width' || name === 'height' || name === 'xmlns') continue;
        props[name] = root.attrs[name];
      }
      const children = root.children.map((child, index) => renderNode(child, 'r' + index));
      return children.length === 0 ? h('svg', props) : h('svg', props, children);
    }

    function viewBoxRatio(viewBox) {
      const parts = String(viewBox).trim().split(/[\s,]+/).map(Number);
      if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) return '16 / 9';
      return parts[2] + ' / ' + parts[3];
    }

    function VisualCard(props) {
      const t = props.fallbackT;
      const args = props.block && props.block.args;
      const phase = props.phase;
      const title = (readText(args, 'title') || t('untitled')).slice(0, 80);
      const caption = readText(args, 'caption');
      const namespace = String(useId()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'v';
      const probe = probeArgs(args);
      const failed = phase === 'result' && Boolean(props.block && props.block.isError);

      let body;
      let state;
      if (phase !== 'result') {
        state = 'loading';
        const lines = readArray(args, 'loading');
        const loading = lines && lines.length > 0 ? lines[0].slice(0, 80) : t('drawing');
        const progress = readProgress(args);
        body = h(
          'div',
          { className: 'dsv-skeleton', 'aria-busy': 'true' },
          h('div', { className: 'dsv-skel-line', 'data-w': '80' }),
          h('div', { className: 'dsv-skel-line', 'data-w': '55' }),
          h('div', { className: 'dsv-skel-line', 'data-w': '35' }),
          h('div', { className: 'dsv-loading' }, loading),
          progress === null ? null : h('div', { className: 'dsv-progress' }, t('progress') + ' ' + progress + ' KB'),
        );
      } else if (failed) {
        state = 'error';
        const svg = readText(args, 'svg');
        let reason = t('notRendered');
        if (svg !== null) {
          try {
            normalizeSvg(svg, namespace);
          } catch (error) {
            reason = error && error.message ? error.message : String(error);
          }
        }
        body = errorBlock(t, reason);
      } else {
        const svg = readText(args, 'svg');
        if (svg === null) {
          state = 'error';
          body = errorBlock(t, t('noPayload'));
        } else {
          try {
            const normalized = normalizeSvg(svg, namespace);
            state = 'ready';
            body = renderSvg(normalized.root, title, viewBoxRatio(normalized.root.attrs.viewBox));
          } catch (error) {
            state = 'error';
            body = errorBlock(t, error && error.message ? error.message : String(error));
          }
        }
      }

      return h(
        'figure',
        {
          className: 'dsv-card',
          'data-tool': TOOL,
          'data-state': state,
          'data-phase': phase,
          'data-dsv-args': probe,
          style: { margin: '6px 0' },
        },
        h(
          'div',
          { className: 'dsv-head' },
          h(
            'span',
            { className: 'dsv-mark', 'aria-hidden': true },
            h(
              'svg',
              { viewBox: '0 0 16 16', width: 14, height: 14, focusable: 'false' },
              h('rect', { x: 1.5, y: 1.5, width: 13, height: 13, rx: 3, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2 }),
              h('path', { d: 'M4.5 9.5 7 6.8l2.1 1.9L11.8 5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
            ),
          ),
          h('span', { className: 'dsv-title', title: title }, title),
          h('span', { className: 'dsv-kind' }, t('badge')),
        ),
        h('div', { className: 'dsv-canvas' }, body),
        caption === null ? null : h('figcaption', { className: 'dsv-caption' }, caption.slice(0, 200)),
      );
    }

    function errorBlock(t, reason) {
      return h(
        'div',
        { className: 'dsv-error', role: 'alert' },
        h('div', { className: 'dsv-error-title' }, t('failed')),
        h('div', { className: 'dsv-error-body' }, String(reason).slice(0, 300)),
        h('div', { className: 'dsv-error-hint' }, t('failedHint')),
      );
    }

    /** Keeps one broken card from blanking the whole slot entry. */
    class VisualBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { failed: false };
      }

      static getDerivedStateFromError() {
        return { failed: true };
      }

      componentDidCatch(error) {
        console.error('[dsh-visualizer] visual card failed:', error);
      }

      render() {
        if (this.state.failed) {
          return h('div', { className: 'dsv-card', 'data-tool': TOOL, 'data-state': 'error' },
            h('div', { className: 'dsv-error', role: 'alert' },
              h('div', { className: 'dsv-error-title' }, this.props.fallback),
              h('div', { className: 'dsv-error-body' }, this.props.fallbackHint)));
        }
        return this.props.children;
      }
    }

    /** A percentage number, one decimal at most. */
    function chartPercent(value) {
      return formatChartNumber(Math.round(value * 10) / 10) + '%';
    }

    /** The tooltip and aria text for one category column: data words only. */
    function chartTooltip(chart, index) {
      const rows = [chart.categories[index]];
      for (const series of chart.series) {
        const value = series.values[index];
        rows.push((series.name === undefined ? '' : series.name + ' ') + withUnit(value, chart.unit));
      }
      return rows;
    }

    /** One column-sized button that carries the values and shows them on hover or focus. */
    function chartHotspot(chart, spot, totalW, totalH) {
      const pct = (a, b) => (a / b) * 100;
      const center = ((spot.x + spot.width / 2) / totalW) * 100;
      const side = center < 15 ? 'start' : center > 85 ? 'end' : null;
      const rows = chartTooltip(chart, spot.index);
      return h(
        'button',
        {
          key: 'h' + spot.index,
          type: 'button',
          className: 'dsv-ct-hot',
          tabIndex: 0,
          'aria-label': rows.join(', '),
          'data-side': side,
          style: {
            left: pct(spot.x, totalW) + '%',
            top: pct(spot.y, totalH) + '%',
            width: pct(spot.width, totalW) + '%',
            height: pct(spot.height, totalH) + '%',
          },
        },
        h(
          'span',
          { className: 'dsv-ct-tip' },
          h('span', { className: 'dsv-ct-tip-cat' }, rows[0]),
          rows.slice(1).map((line, index) => h('span', { key: 'l' + index, className: 'dsv-ct-tip-line' }, line)),
        ),
      );
    }

    /** A vertical-bars or line chart body, from xyLayout geometry. */
    function xyChartBody(chart, layout) {
      const children = [];
      for (const tick of layout.ticks) {
        children.push(h('line', { key: 'g' + tick.value, x1: layout.x0, y1: tick.y, x2: layout.x1, y2: tick.y, className: 'dsv-ct-grid' }));
        children.push(h('text', { key: 't' + tick.value, x: layout.x0 - 6, y: tick.y + 3.5, 'text-anchor': 'end', className: 'dsv-ct-tick' }, tick.label));
      }
      if (layout.zeroY !== null) {
        children.push(h('line', { key: 'zero', x1: layout.x0, y1: layout.zeroY, x2: layout.x1, y2: layout.zeroY, className: 'dsv-ct-axis' }));
      }
      for (const label of layout.labels) {
        if (!label.show) continue;
        children.push(h('text', { key: 'c' + label.index, x: label.x, y: layout.labelY, 'text-anchor': 'middle', className: 'dsv-ct-cat' }, label.text));
      }
      if (chart.kind === 'bar') {
        for (const bar of layout.bars) {
          children.push(h('rect', { key: 'b' + bar.series + '-' + bar.index, x: bar.x, y: bar.y, width: bar.width, height: bar.height, fill: CHART_COLORS[bar.series % CHART_COLORS.length], className: 'dsv-ct-bar' }));
        }
      } else {
        for (const line of layout.lines) {
          const color = CHART_COLORS[line.series % CHART_COLORS.length];
          for (let i = 0; i < line.segments.length; i++) {
            children.push(h('polyline', { key: 'p' + line.series + '-' + i, points: line.segments[i].map((p) => p[0] + ',' + p[1]).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', className: 'dsv-ct-line' }));
          }
          for (const dot of line.dots) {
            children.push(h('circle', { key: 'd' + line.series + '-' + dot.index, cx: dot.cx, cy: dot.cy, r: 3, fill: color, className: 'dsv-ct-dot' }));
          }
        }
      }
      const svg = h('svg', { viewBox: '0 0 ' + layout.width + ' ' + layout.height, className: 'dsv-chart-svg', preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': true, focusable: 'false' }, children);
      const hotspots = layout.hotspots.map((spot) => chartHotspot(chart, spot, layout.width, layout.height));
      return h('div', { className: 'dsv-chart-plot' }, svg, hotspots);
    }

    /** A horizontal-bars body, from hbarLayout geometry. */
    function hbarChartBody(chart, layout) {
      const children = [];
      for (const tick of layout.ticks) {
        if (!tick.show) continue;
        children.push(h('line', { key: 'g' + tick.value, x1: tick.x, y1: layout.top, x2: tick.x, y2: layout.bottom, className: 'dsv-ct-grid' }));
        children.push(h('text', { key: 't' + tick.value, x: tick.x, y: layout.axisY + 14, 'text-anchor': 'middle', className: 'dsv-ct-tick' }, tick.label));
      }
      children.push(h('line', { key: 'zero', x1: layout.zeroX, y1: layout.top, x2: layout.zeroX, y2: layout.bottom, className: 'dsv-ct-axis' }));
      for (const row of layout.rows) {
        children.push(h('text', { key: 'c' + row.index, x: layout.x0 - 8, y: row.y + row.height / 2 + 3.5, 'text-anchor': 'end', className: 'dsv-ct-cat' }, row.label));
        for (const bar of row.bars) {
          children.push(h('rect', { key: 'b' + bar.series + '-' + row.index, x: bar.x, y: bar.y, width: bar.width, height: bar.height, fill: CHART_COLORS[bar.series % CHART_COLORS.length], className: 'dsv-ct-bar' }));
        }
        if (layout.single && row.bars.length === 1) {
          const bar = row.bars[0];
          const after = bar.end < layout.x1 - 48;
          children.push(h('text', {
            key: 'v' + row.index,
            x: after ? bar.end + 6 : bar.end - 6,
            y: row.y + row.height / 2 + 3.5,
            'text-anchor': after ? 'start' : 'end',
            className: 'dsv-ct-val',
          }, withUnit(bar.value, chart.unit)));
        }
      }
      const svg = h('svg', { viewBox: '0 0 ' + layout.width + ' ' + layout.height, className: 'dsv-chart-svg', preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': true, focusable: 'false' }, children);
      const hotspots = layout.hotspots.map((spot) => chartHotspot(chart, spot, layout.width, layout.height));
      return h('div', { className: 'dsv-chart-plot' }, svg, hotspots);
    }

    /** A donut body: ring slices plus the legend with every value. */
    function donutChartBody(chart, layout) {
      const slices = [];
      for (const slice of layout.slices) {
        if (slice.path === null) continue;
        slices.push(h('path', {
          key: 's' + slice.index,
          d: slice.path,
          fill: CHART_COLORS[slice.index % CHART_COLORS.length],
          className: 'dsv-ct-slice',
          tabIndex: 0,
          'aria-label': chart.categories[slice.index] + ': ' + withUnit(slice.value, chart.unit) + ' (' + chartPercent(slice.percent) + ')',
        }));
      }
      const svg = h('svg', { viewBox: '0 0 ' + layout.size + ' ' + layout.size, className: 'dsv-ct-donut-svg' }, slices);
      const legend = layout.slices.map((slice) => h('div', { key: 'r' + slice.index, className: 'dsv-ct-drow' },
        h('span', { className: 'dsv-ct-swatch', style: { background: CHART_COLORS[slice.index % CHART_COLORS.length] } }),
        h('span', { className: 'dsv-ct-dname' }, chart.categories[slice.index]),
        h('span', { className: 'dsv-ct-dval' }, withUnit(slice.value, chart.unit))));
      return h('div', { className: 'dsv-ct-donut' }, svg, h('div', { className: 'dsv-ct-donut-legend' }, legend));
    }

    /** The chart figure: title, legend, and one body per kind. */
    function ChartView(props) {
      const chart = props.chart;
      const layout = chartLayout(chart);
      const title = typeof chart.title === 'string' && chart.title.trim() !== '' ? chart.title.slice(0, 80) : null;
      const multi = chart.series.length > 1;
      const head = [];
      if (layout.kind !== 'donut' && multi) {
        for (let s = 0; s < chart.series.length; s++) {
          head.push(h(
            'span',
            { key: 'k' + s, className: 'dsv-ct-key' },
            h('span', {
              className: layout.kind === 'line' ? 'dsv-ct-swatch dsv-ct-swatch-line' : 'dsv-ct-swatch',
              style: { background: CHART_COLORS[s % CHART_COLORS.length] },
            }),
            chart.series[s].name === undefined ? null : h('span', null, chart.series[s].name),
          ));
        }
      }
      if (typeof chart.unit === 'string' && chart.unit !== '' && layout.kind !== 'donut' && !(layout.kind === 'hbar' && !multi)) {
        head.push(h('span', { key: 'unit', className: 'dsv-ct-unit' }, chart.unit));
      }
      return h(
        'figure',
        { className: 'dsv-chart', 'data-kind': layout.kind },
        title === null ? null : h('div', { className: 'dsv-chart-title' }, title),
        head.length === 0 ? null : h('div', { className: 'dsv-chart-head' }, head),
        h('div', { className: 'dsv-chart-body' },
          layout.kind === 'donut' ? donutChartBody(chart, layout)
            : layout.kind === 'hbar' ? hbarChartBody(chart, layout)
              : xyChartBody(chart, layout)),
      );
    }

    /**
     * One dsh-ui Markdown fence: a chart when the body parses to exactly one
     * chart object, a text-free placeholder while that chart still streams,
     * and the original code block for everything else.
     */
    function ChartFenceLayer(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      try {
        const parsed = parseDshUiChart(props.code, { streaming: Boolean(props.streaming) });
        if (parsed.status === 'ok') {
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(ChartView, { chart: parsed.chart }),
          );
        }
        if (parsed.status === 'incomplete') {
          return h('div', { className: 'dsv-chart-skeleton', 'aria-busy': true });
        }
      } catch (error) {
        console.error('[dsh-visualizer] chart fence failed:', error);
      }
      return props.children;
    }

    /** Lazy args view over one dsh-visual fence: the code block body is the payload. */
    function fenceArgs(code, title) {
      return {
        text(key) {
          if (key === 'svg') return code.trim() === '' ? null : code;
          if (key === 'title') return title;
          return null;
        },
        stringLength(key) {
          return key === 'svg' ? code.length : undefined;
        },
      };
    }

    /**
     * One dsh-visual Markdown fence: a body that is one complete SVG document
     * renders as a card at the fence position. While the reply streams, an
     * unparsed body shows the preparing skeleton; a settled body that fails
     * validation keeps the original code block.
     */
    function VisualFenceLayer(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      const code = typeof props.code === 'string' ? props.code : '';
      const meta = typeof props.meta === 'string' ? props.meta.trim() : '';
      const title = meta === '' ? null : meta.slice(0, 80);
      const streaming = props.streaming === true;
      if (code.trim() !== '') {
        try {
          normalizeSvg(code, 'f');
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(VisualCard, { block: { args: fenceArgs(code, title), isError: false }, phase: 'result', fallbackT: t }),
          );
        } catch (error) {
          if (!streaming) return props.children;
        }
      }
      if (streaming) {
        return h(
          VisualBoundary,
          { fallback: t('boundary'), fallbackHint: t('failedHint') },
          h(VisualCard, { block: { args: fenceArgs(code, title), isError: false }, phase: 'preparing', fallbackT: t }),
        );
      }
      return props.children;
    }

    /** Install the card stylesheet once and drop it again on teardown. */
    function installStyles() {
      const tagId = 'dsh-visualizer/card';
      if (typeof document === 'undefined' || document.querySelector('style[data-plugin-css="' + tagId + '"]')) {
        return function () {};
      }
      const tag = document.createElement('style');
      tag.dataset.plugin = 'dsh-visualizer';
      tag.dataset.pluginCss = tagId;
      tag.textContent = CSS;
      document.head.append(tag);
      return function () {
        tag.remove();
      };
    }

    return {
      name: 'visualizer',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(function () {
          return ctx.locale.register(NS, { zh: zh, en: en });
        }, 'dsh-visualizer: dictionaries');
        const t = ctx.locale.bind(NS);
        ctx.effect(installStyles, 'dsh-visualizer: card styles');

        const VisualRow = function VisualRow(props) {
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(VisualCard, Object.assign({}, props, { fallbackT: t })),
          );
        };

        ctx.effect(function () {
          return ctx.slots.inject(SLOT, function () {
            return ctx.slots.register(
              { name: SLOT, key: TOOL, locale: NS },
              VisualRow,
            );
          });
        }, 'dsh-visualizer: visual row');

        ctx.effect(function () {
          return ctx.slots.inject(FENCE, function () {
            return ctx.slots.register(
              { name: FENCE, key: FENCE_KEY, id: 'dsh-visualizer/fence/dsh-ui', locale: NS },
              ChartFenceLayer,
            );
          });
        }, 'dsh-visualizer: chart fence');

        ctx.effect(function () {
          return ctx.slots.inject(FENCE, function () {
            return ctx.slots.register(
              { name: FENCE, key: VISUAL_FENCE_KEY, id: 'dsh-visualizer/fence/dsh-visual', locale: NS },
              VisualFenceLayer,
            );
          });
        }, 'dsh-visualizer: visual fence');
      },
    };
  },
});
