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
 *  - The dsh-ui fence has two layers: this card layer (order -100, outermost)
 *    and the chart layer (order 0, inner). A body that parses to component
 *    objects renders as a component card here; a top-level chart object, an
 *    unidentified body, and every over-limit body fall through to the inner
 *    layers by rendering props.children. A body that names a component but
 *    cannot parse renders the raw source with a resend button; the resend
 *    click and the options/confirm answers are sent as user messages through
 *    ctx.sessions.binding(sessionId).session.prompt, the same face the shipped
 *    conversation service uses; a host without that binding degrades to
 *    copying the reply text to the clipboard.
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

    /*__CARDS__*/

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
      cardAnswered: '已回答',
      cardExpired: '已过期',
      cardWaiting: '等待回答',
      cardSingle: '单选',
      cardMulti: '多选',
      cardSubmit: '提交选择',
      cardResend: '让它重发',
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
      cardAnswered: 'Answered',
      cardExpired: 'Expired',
      cardWaiting: 'Awaiting answer',
      cardSingle: 'Single choice',
      cardMulti: 'Multi-select',
      cardSubmit: 'Submit choices',
      cardResend: 'Ask it to resend',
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
      '.dsv-cards{display:flex;flex-direction:column;margin:6px 0;border:.5px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}',
      '.dsv-cards-title{padding:10px 12px 0;color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);',
      'line-height:20px;font-weight:600;overflow-wrap:anywhere}',
      '.dsv-cards-body{padding:8px 12px 10px;display:flex;flex-direction:column;min-width:0}',
      '.dsv-cards-skeleton{min-height:140px;margin:6px 0;background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-md,8px)}',
      '.dsv-cards-source{margin:8px 12px;padding:10px 12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.55;',
      'color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-all;max-height:220px;overflow:auto}',
      '.dsv-cards-resend{align-self:flex-start;margin:0 12px 12px;border:1px solid color-mix(in oklab,var(--dsw-alias-brand-primary) 55%,transparent);',
      'color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:var(--dsw-radius-md,8px);',
      'padding:6px 16px;font:inherit;font-size:13px;cursor:pointer}',
      '.dsv-cards-resend:disabled{opacity:.55;cursor:default}',
      '.dsv-cards-resend:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-tone-good{--dsvc-c:var(--dsw-alias-state-success-primary)}',
      '.dsvc-tone-warn{--dsvc-c:var(--dsw-alias-state-warn-primary)}',
      '.dsvc-tone-bad{--dsvc-c:var(--dsw-alias-state-error-primary)}',
      '.dsvc-tone-info{--dsvc-c:var(--dsw-alias-state-business-primary)}',
      '.dsvc-tone-muted{--dsvc-c:var(--dsw-alias-label-secondary)}',
      '.dsvc-stack{display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.dsvc-row{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch}',
      '.dsvc-row-cell{flex:1 1 var(--dsvc-minw,160px);min-width:0}',
      '.dsvc-text{font-size:var(--dsh-content-font-size-secondary,14px);color:var(--dsw-alias-label-primary);line-height:22px;overflow-wrap:anywhere}',
      '.dsvc-text p{margin:0 0 6px}.dsvc-text p:last-child{margin-bottom:0}',
      '.dsvc-text b{font-weight:600}',
      '.dsvc-text code{font-family:ui-monospace,Consolas,monospace;font-size:.86em;background:var(--dsw-alias-markdown-inline-code);padding:1px 5px;border-radius:5px}',
      '.dsvc-text mark{background:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 25%,transparent);color:inherit;padding:0 3px;border-radius:3px}',
      '.dsvc-text.dsvc-tone-good{color:var(--dsw-alias-state-success-primary)}',
      '.dsvc-text.dsvc-tone-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.dsvc-text.dsvc-tone-bad{color:var(--dsw-alias-state-error-primary)}',
      '.dsvc-text.dsvc-tone-info{color:var(--dsw-alias-state-business-primary)}',
      '.dsvc-text.dsvc-tone-muted{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsvc-metric{padding:2px 0}',
      '.dsvc-metric-lbl{display:flex;align-items:center;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);',
      'white-space:nowrap;overflow:hidden}',
      '.dsvc-metric-lbl-t{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.dsvc-metric-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsvc-c,var(--dsw-alias-label-primary))}',
      '.dsvc-metric-val{margin-top:4px;font-size:26px;font-weight:600;letter-spacing:-.01em;line-height:1.15;',
      'color:var(--dsvc-c,var(--dsw-alias-label-primary));font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
      '.dsvc-metric-unit{font-size:14px;font-weight:400;color:var(--dsw-alias-label-secondary);margin-left:2px}',
      '.dsvc-metric-cap{margin-top:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);',
      'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.dsvc-chart{min-width:0}',
      '.dsvc-chart-note{margin-top:6px;padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l1);font-size:11px;',
      'color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums}',
      '.dsvc-steps{display:flex;flex-direction:column}',
      '.dsvc-step{display:flex;gap:12px}',
      '.dsvc-step-rail{display:flex;flex-direction:column;align-items:center}',
      '.dsvc-step-g{width:22px;height:22px;border-radius:50%;flex:none;display:grid;place-items:center;',
      'border:2px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary-inverted);background:var(--dsw-alias-bg-layer-2)}',
      '.dsvc-step-g-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-g.done{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-g.current{border-color:var(--dsw-alias-brand-primary);background:color-mix(in oklab,var(--dsw-alias-brand-primary) 10%,transparent)}',
      '.dsvc-step-g.failed{background:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '.dsvc-step-ln{width:2px;flex:1;background:var(--dsw-alias-border-l1);min-height:14px;margin:2px 0}',
      '.dsvc-step-ln.done{background:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-bd{flex:1;padding-bottom:12px;min-width:0}',
      '.dsvc-steps .dsvc-step:last-child .dsvc-step-bd{padding-bottom:2px}',
      '.dsvc-step-l{font-size:14px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.dsvc-step-l.current{color:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-l.failed{color:var(--dsw-alias-state-error-primary)}',
      '.dsvc-step-d{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);margin-top:1px}',
      '.dsvc-callout{display:flex;gap:10px;padding:11px 13px;border-radius:var(--dsw-radius-md,8px);font-size:13px;line-height:20px;',
      'align-items:flex-start;color:var(--dsw-alias-label-primary);',
      'background:color-mix(in oklab,var(--dsvc-c,var(--dsw-alias-state-business-primary)) 8%,transparent);',
      'border:.5px solid color-mix(in oklab,var(--dsvc-c,var(--dsw-alias-state-business-primary)) 22%,transparent)}',
      '.dsvc-callout-ic{flex:none;display:inline-flex;color:var(--dsvc-c,var(--dsw-alias-state-business-primary));margin-top:2px}',
      '.dsvc-callout-tt{font-weight:600;margin-bottom:2px}',
      '.dsvc-callout-ct{color:var(--dsw-alias-label-secondary)}',
      '.dsvc-callout-ct p{margin:0 0 4px}.dsvc-callout-ct p:last-child{margin:0}',
      '.dsvc-compare{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}',
      '.dsvc-compare-col{background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-md,8px);padding:12px;border:1px solid transparent;min-width:0}',
      '.dsvc-compare-col.rec{border-color:var(--dsw-alias-brand-primary)}',
      '.dsvc-compare-hd{display:flex;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap}',
      '.dsvc-compare-t{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dsvc-compare-badge{font-size:10.5px;border-radius:99px;padding:1px 8px;color:var(--dsw-alias-brand-primary);',
      'background:color-mix(in oklab,var(--dsw-alias-brand-primary) 12%,transparent);',
      'border:1px solid color-mix(in oklab,var(--dsw-alias-brand-primary) 40%,transparent)}',
      '.dsvc-compare-rw{display:flex;justify-content:space-between;gap:8px;padding:5px 0;font-size:12px;line-height:18px;',
      'border-top:1px solid var(--dsw-alias-border-l2)}',
      '.dsvc-compare-col .dsvc-compare-rw:first-of-type{border-top:none}',
      '.dsvc-compare-k{color:var(--dsw-alias-label-caption);min-width:0}',
      '.dsvc-compare-v{font-weight:600;font-variant-numeric:tabular-nums;text-align:right;overflow-wrap:anywhere}',
      '.dsvc-optcard{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);padding:6px;min-width:0}',
      '.dsvc-opt-st{display:flex;align-items:center;gap:8px;padding:6px 10px 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.dsvc-opt-chip{flex:none;font-size:11px;border-radius:99px;padding:2px 10px;border:1px solid var(--dsw-alias-border-l1);',
      'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}',
      '.dsvc-opt-st.answered .dsvc-opt-chip{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in oklab,var(--dsw-alias-state-success-primary) 45%,transparent)}',
      '.dsvc-opt-st.waiting .dsvc-opt-chip{color:var(--dsw-alias-state-business-primary)}',
      '.dsvc-opt-st.expired .dsvc-opt-chip{color:var(--dsw-alias-label-caption)}',
      '.dsvc-opt-sum{color:var(--dsw-alias-label-primary);font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsvc-optrow{display:flex;align-items:flex-start;gap:10px;width:100%;text-align:left;margin:4px 0;padding:11px 13px;min-width:0;',
      'background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);',
      'color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer}',
      '.dsvc-optrow:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dsvc-optrow:disabled{opacity:.55;cursor:default}',
      '.dsvc-optrow:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-optrow.sel{border-color:var(--dsw-alias-brand-primary);background:color-mix(in oklab,var(--dsw-alias-brand-primary) 8%,transparent)}',
      '.dsvc-opt-mk{width:18px;height:18px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);flex:none;margin-top:1px;',
      'display:grid;place-items:center;color:var(--dsw-alias-label-primary-inverted)}',
      '.dsvc-optrow.multi .dsvc-opt-mk{border-radius:6px}',
      '.dsvc-optrow.sel .dsvc-opt-mk{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary)}',
      '.dsvc-opt-tx{flex:1;min-width:0}',
      '.dsvc-opt-l{font-size:14px;line-height:20px}',
      '.dsvc-opt-d{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);margin-top:1px}',
      '.dsvc-opt-submit{display:block;width:calc(100% - 4px);margin:6px 2px;border:none;cursor:pointer;',
      'background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-color);border-radius:var(--dsw-radius-md,8px);',
      'padding:9px;font:inherit;font-size:13px;font-weight:600}',
      '.dsvc-opt-submit:disabled{opacity:.5;cursor:default}',
      '.dsvc-opt-submit:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-freetxt{display:flex;gap:8px;margin:6px 0;padding:0 2px}',
      '.dsvc-freetxt-input{flex:1;min-width:0;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);padding:9px 12px;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px}',
      '.dsvc-freetxt-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
      '.dsvc-freetxt-btn{border:none;cursor:pointer;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-color);',
      'border-radius:var(--dsw-radius-md,8px);padding:0 16px;font:inherit;font-size:13px;font-weight:600}',
      '.dsvc-freetxt-btn:disabled{opacity:.5;cursor:default}',
      '.dsvc-freetxt-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-confirm{display:flex;gap:10px;align-items:center}',
      '.dsvc-confirm-cf{flex:1;border:none;cursor:pointer;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-color);',
      'border-radius:var(--dsw-radius-md,8px);padding:11px;font:inherit;font-weight:600;font-size:14px}',
      '.dsvc-confirm-cc{border:1px solid var(--dsw-alias-border-l1);cursor:pointer;background:var(--dsw-alias-bg-layer-1,#fff);',
      'border-radius:var(--dsw-radius-md,8px);padding:11px 16px;color:var(--dsw-alias-label-secondary);font:inherit;font-size:14px}',
      '.dsvc-confirm-cf:disabled,.dsvc-confirm-cc:disabled{opacity:.5;cursor:default}',
      '.dsvc-confirm-cf:focus-visible,.dsvc-confirm-cc:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-confirm-done{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
      '.dsvc-confirm-chip{font-size:11px;color:var(--dsw-alias-state-success-primary);border-radius:99px;padding:2px 10px;',
      'border:1px solid color-mix(in oklab,var(--dsw-alias-state-success-primary) 45%,transparent)}',
      '.dsvc-confirm-done.waiting .dsvc-confirm-chip{color:var(--dsw-alias-label-caption);border-color:var(--dsw-alias-border-l1)}',
      '.dsvc-skip{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:var(--dsw-radius-sm,6px);',
      'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-caption);font-size:12px;line-height:18px}',
      '.dsvc-skip-broken{border-left:2px solid var(--dsw-alias-state-warn-primary)}',
      '.dsvc-skip-name{font-family:ui-monospace,Consolas,monospace;font-size:11px;border:1px dashed var(--dsw-alias-border-l2);border-radius:5px;padding:1px 6px}',
      '@media (max-width:560px){.dsvc-compare{grid-template-columns:1fr 1fr}.dsvc-metric-val{font-size:22px}}',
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


    /** The fixed message the resend button injects as a user message. */
    const RESEND_MESSAGE = '这块 dsh-ui 卡片无法解析，请修正 JSON 后重发';

    /**
     * Copy one reply receipt to the clipboard when the session channel is
     * unavailable, so the user can still paste the answer as a message.
     * @param {string} text the reply text
     * @returns {boolean} whether the clipboard write was dispatched
     */
    function copyReceipt(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard
          && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text);
          return true;
        }
      } catch (error) {
        // Clipboard access is best-effort; the card stays actionable.
      }
      return false;
    }

    /**
     * The session channel for card answers: prompt() on the bound session,
     * the same face the shipped conversation service uses for sends. The
     * browser is the owning peer, so no further permission gate applies.
     * @param {object} ctx the client plugin context with the sessions service
     * @returns {function(string, string, string): boolean} sendReply(sessionId, text, placement)
     */
    function makeCardSender(ctx) {
      return function sendCardReply(sessionId, text, placement) {
        try {
          const binding = ctx.sessions && typeof ctx.sessions.binding === 'function'
            ? ctx.sessions.binding(sessionId)
            : undefined;
          const session = binding && binding.session;
          if (session && typeof session.prompt === 'function') {
            const outcome = session.prompt(
              [{ type: 'text', text: text }],
              placement === 'steer' ? 'steer' : 'queue',
            );
            if (outcome && typeof outcome.then === 'function') {
              outcome.then(function (result) {
                if (!result || result.ok !== true) {
                  console.error('[dsh-visualizer] card reply was not accepted');
                }
              }, function (error) {
                console.error('[dsh-visualizer] card reply failed:', error);
              });
            }
            return true;
          }
        } catch (error) {
          console.error('[dsh-visualizer] card reply failed:', error);
        }
        return false;
      };
    }

    function toneClass(tone) {
      return tone ? ' dsvc-tone-' + tone : '';
    }

    /** A small check glyph for selected options and finished steps. */
    function svgCheck() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 11, height: 11, focusable: 'false', 'aria-hidden': true },
        h('path', {
          d: 'M3.5 8.5 6.5 11.5 12.5 4.5',
          fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }),
      );
    }

    /** A small cross glyph for failed steps. */
    function svgCross() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 11, height: 11, focusable: 'false', 'aria-hidden': true },
        h('path', {
          d: 'M4.5 4.5 11.5 11.5 M11.5 4.5 4.5 11.5',
          fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round',
        }),
      );
    }

    /** The callout icon for one tone: information, check, warning, or cross. */
    function calloutIcon(tone) {
      if (tone === 'good') return svgCheck();
      if (tone === 'bad') return svgCross();
      if (tone === 'warn') {
        return h(
          'svg',
          { viewBox: '0 0 16 16', width: 15, height: 15, focusable: 'false', 'aria-hidden': true },
          h('path', {
            d: 'M8 2.2 14.6 13.4 H1.4 Z',
            fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linejoin': 'round',
          }),
          h('line', { x1: 8, y1: 6.2, x2: 8, y2: 9.6, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
          h('circle', { cx: 8, cy: 11.4, r: 0.9, fill: 'currentColor' }),
        );
      }
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 15, height: 15, focusable: 'false', 'aria-hidden': true },
        h('circle', { cx: 8, cy: 8, r: 6.6, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4 }),
        h('circle', { cx: 8, cy: 5.2, r: 1, fill: 'currentColor' }),
        h('line', { x1: 8, y1: 7.6, x2: 8, y2: 11.4, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
      );
    }

    /** The numeric truncation note under an embedded chart: kept/total pairs. */
    function noteTexts(notes) {
      return notes.map(function (note) {
        return note.kept + '/' + note.total;
      });
    }

    function noteAria(notes) {
      return notes.map(function (note) {
        return (note.kind === 'points' ? '数据点' : '序列') + ' ' + note.kept + '/' + note.total;
      }).join('，');
    }

    /** One metric value split into prefix, number, and unit for styling. */
    function splitMetricValue(value) {
      const match = String(value).match(/^\s*([^\d\s]{0,2})\s*([-+−]?\d[\d,]*(?:\.\d+)?)\s*(%|‰|[A-Za-z]{1,3}|[一-鿿]{1,2})?\s*$/);
      if (!match) return null;
      return { pre: match[1] || '', num: match[2], unit: match[3] || '' };
    }

    /** Inline tokens of one paragraph as React children, breaking lines. */
    function renderTokens(tokens) {
      const out = [];
      tokens.forEach(function (token, index) {
        if (token.kind === 'text') {
          const parts = token.text.split('\n');
          parts.forEach(function (part, partIndex) {
            if (partIndex > 0) out.push(h('br', { key: 'br' + index + '-' + partIndex }));
            if (part !== '') out.push(part);
          });
          return;
        }
        const tag = token.kind === 'bold' ? 'b' : token.kind === 'code' ? 'code' : 'mark';
        out.push(h(tag, { key: 't' + index }, token.text));
      });
      return out;
    }

    /** dsh-ui text as paragraphs with inline markup. */
    function renderParagraphs(text) {
      return textParagraphs(text).map(function (paragraph, index) {
        return h('p', { key: 'p' + index }, renderTokens(paragraph.tokens));
      });
    }

    function CardText(props) {
      const node = props.node;
      return h('div', { className: 'dsvc-text' + toneClass(node.tone) }, renderParagraphs(node.text));
    }

    function CardMetric(props) {
      const node = props.node;
      const split = splitMetricValue(node.value);
      const valueChildren = [];
      if (split !== null) {
        if (split.pre !== '') valueChildren.push(split.pre);
        valueChildren.push(split.num);
        if (split.unit !== '') {
          valueChildren.push(h('span', { key: 'u', className: 'dsvc-metric-unit' }, split.unit));
        }
      } else {
        valueChildren.push(node.value);
      }
      return h(
        'div',
        { className: 'dsvc-metric' + toneClass(node.tone) },
        h(
          'div',
          { className: 'dsvc-metric-lbl' },
          node.tone === null ? null : h('span', { className: 'dsvc-metric-dot', 'aria-hidden': true }),
          h('span', { className: 'dsvc-metric-lbl-t' }, node.label),
        ),
        h.apply(null, ['div', { className: 'dsvc-metric-val' }].concat(valueChildren)),
        node.caption === null ? null : h('div', { className: 'dsvc-metric-cap' }, node.caption),
      );
    }

    /** One chart embedded in a card, reusing the chart renderer. */
    function CardChart(props) {
      const node = props.node;
      const notes = noteTexts(node.notes);
      return h(
        'div',
        { className: 'dsvc-chart' },
        h(ChartView, { chart: node.chart }),
        notes.length === 0 ? null : h(
          'div',
          { className: 'dsvc-chart-note', 'aria-label': noteAria(node.notes) },
          notes.join('，'),
        ),
      );
    }

    function stepGlyph(status) {
      const glyph = status === 'done' ? svgCheck() : status === 'failed' ? svgCross()
        : status === 'current' ? h('span', { className: 'dsvc-step-g-dot' }) : null;
      return h('span', { className: 'dsvc-step-g ' + status, 'aria-hidden': true }, glyph);
    }

    function CardSteps(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-steps' },
        node.items.map(function (item, index) {
          const last = index === node.items.length - 1;
          return h(
            'div',
            { key: 's' + index, className: 'dsvc-step' },
            h(
              'div',
              { className: 'dsvc-step-rail' },
              stepGlyph(item.status),
              last ? null : h('div', { className: 'dsvc-step-ln' + (item.status === 'done' ? ' done' : '') }),
            ),
            h(
              'div',
              { className: 'dsvc-step-bd' },
              h('div', { className: 'dsvc-step-l ' + item.status }, item.label),
              item.detail === null ? null : h('div', { className: 'dsvc-step-d' }, item.detail),
            ),
          );
        }),
      );
    }

    function CardCallout(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-callout' + toneClass(node.tone), role: 'note' },
        h('span', { className: 'dsvc-callout-ic' }, calloutIcon(node.tone)),
        h(
          'div',
          { className: 'dsvc-callout-bd' },
          node.title === null ? null : h('div', { className: 'dsvc-callout-tt' }, node.title),
          h('div', { className: 'dsvc-callout-ct' }, renderParagraphs(node.text)),
        ),
      );
    }

    function CardCompare(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-compare' },
        node.items.map(function (item, index) {
          const recommended = item.badge === '推荐' || item.badge === '热门';
          return h(
            'div',
            { key: 'col' + index, className: 'dsvc-compare-col' + (recommended ? ' rec' : '') },
            h(
              'div',
              { className: 'dsvc-compare-hd' },
              h('span', { className: 'dsvc-compare-t' }, item.title),
              item.badge === null ? null : h('span', { className: 'dsvc-compare-badge' }, item.badge),
            ),
            item.rows.map(function (row, rowIndex) {
              return h(
                'div',
                { key: 'r' + rowIndex, className: 'dsvc-compare-rw' },
                h('span', { className: 'dsvc-compare-k' }, row[0]),
                h('span', { className: 'dsvc-compare-v' }, row[1]),
              );
            }),
          );
        }),
      );
    }

    /**
     * Whether the session the card lives in is generating right now. Call this
     * only while rendering: it forwards to the owner's useSession hook, which
     * is invalid outside React's render phase.
     */
    function useRunning(props) {
      const useSession = typeof props.useSession === 'function' ? props.useSession : null;
      if (useSession === null) return false;
      return Boolean(useSession(function (snapshot) {
        return snapshot !== null && typeof snapshot === 'object' && snapshot.running === true;
      }));
    }

    /**
     * Send one answer through the session channel, with the clipboard as the
     * fallback, and report whether the user will see it delivered. The running
     * flag is captured during render, never read through a hook here: this
     * runs inside click handlers, outside React's render phase.
     */
    function deliverAnswer(props, text) {
      let delivered = typeof props.sendReply === 'function'
        ? props.sendReply(props.sessionId, text, props.running === true ? 'steer' : 'queue')
        : false;
      if (!delivered) delivered = copyReceipt(text);
      return delivered;
    }

    function CardOptions(props) {
      const node = props.node;
      const t = props.t;
      const selection = React.useState([]);
      const selected = selection[0];
      const setSelection = selection[1];
      const freetext = React.useState('');
      const freetextValue = freetext[0];
      const setFreetext = freetext[1];
      const answered = React.useState(null);
      const answer = answered[0];
      const setAnswered = answered[1];
      const interactive = props.streaming !== true && answer === null && props.expired !== true;
      const mode = props.expired === true ? 'expired' : props.streaming === true ? 'waiting'
        : answer !== null ? 'answered' : 'live';
      const chip = mode === 'waiting' ? t('cardWaiting')
        : mode === 'answered' ? t('cardAnswered')
          : mode === 'expired' ? t('cardExpired')
            : node.multi ? t('cardMulti') : t('cardSingle');

      function submitAnswer(picks, other) {
        const reply = cardReplyText({ title: props.replyTitle, picks: picks, other: other });
        if (reply === null) return;
        if (deliverAnswer(props, reply)) setAnswered({ picks: picks, other: other || null });
      }

      function toggle(option) {
        if (!interactive) return;
        if (node.multi) {
          setSelection(selected.indexOf(option.label) === -1
            ? selected.concat([option.label])
            : selected.filter(function (label) { return label !== option.label; }));
          return;
        }
        setSelection([option.label]);
        if (!node.freetext) submitAnswer([option.label], null);
      }

      const summary = answer === null ? null
        : answer.picks.concat(answer.other === null ? [] : [answer.other]).join('、');

      return h(
        'div',
        { className: 'dsvc-optcard', 'data-state': mode },
        h(
          'div',
          { className: 'dsvc-opt-st ' + mode },
          h('span', { className: 'dsvc-opt-chip' }, chip),
          summary === null ? null : h('span', { className: 'dsvc-opt-sum' }, summary),
        ),
        node.options.map(function (option, index) {
          const isSelected = (answer !== null ? answer.picks : selected).indexOf(option.label) !== -1;
          return h(
            'button',
            {
              key: 'o' + index,
              type: 'button',
              className: 'dsvc-optrow' + (node.multi ? ' multi' : '') + (isSelected ? ' sel' : ''),
              disabled: !interactive,
              onClick: function () { toggle(option); },
              'aria-pressed': isSelected,
            },
            h('span', { className: 'dsvc-opt-mk', 'aria-hidden': true }, isSelected ? svgCheck() : null),
            h(
              'span',
              { className: 'dsvc-opt-tx' },
              h('span', { className: 'dsvc-opt-l' }, option.label),
              option.description === null ? null : h('span', { className: 'dsvc-opt-d' }, option.description),
            ),
          );
        }),
        node.multi && !node.freetext ? h(
          'button',
          {
            type: 'button',
            className: 'dsvc-opt-submit',
            disabled: !interactive,
            onClick: function () { submitAnswer(selected, null); },
          },
          t('cardSubmit'),
        ) : null,
        node.freetext ? h(
          'div',
          { className: 'dsvc-freetxt' },
          h('input', {
            className: 'dsvc-freetxt-input',
            value: interactive ? freetextValue : (answer !== null && answer.other !== null ? answer.other : ''),
            disabled: !interactive,
            placeholder: node.freetextHint === null ? undefined : node.freetextHint,
            onChange: function (event) {
              setFreetext(typeof event.target === 'object' && event.target !== null ? event.target.value : '');
            },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'dsvc-freetxt-btn',
              disabled: !interactive,
              onClick: function () { submitAnswer(selected, freetextValue.trim()); },
            },
            t('cardSubmit'),
          ),
        ) : null,
      );
    }

    function CardConfirm(props) {
      const node = props.node;
      const t = props.t;
      const answered = React.useState(null);
      const answer = answered[0];
      const setAnswered = answered[1];
      const interactive = props.streaming !== true && answer === null;

      function choose(label) {
        if (!interactive) return;
        const reply = cardReplyText({ title: props.replyTitle, confirm: label });
        if (reply === null) return;
        if (deliverAnswer(props, reply)) setAnswered(label);
      }

      if (answer !== null) {
        return h(
          'div',
          { className: 'dsvc-confirm-done answered' },
          h('span', { className: 'dsvc-confirm-chip' }, t('cardAnswered')),
          h('span', null, answer),
        );
      }
      if (!interactive) {
        return h(
          'div',
          { className: 'dsvc-confirm-done waiting' },
          h('span', { className: 'dsvc-confirm-chip' }, t('cardWaiting')),
        );
      }
      return h(
        'div',
        { className: 'dsvc-confirm' },
        h(
          'button',
          { type: 'button', className: 'dsvc-confirm-cc', onClick: function () { choose(node.cancelLabel); } },
          node.cancelLabel,
        ),
        h(
          'button',
          { type: 'button', className: 'dsvc-confirm-cf', onClick: function () { choose(node.confirmLabel); } },
          node.confirmLabel,
        ),
      );
    }

    /** One skipped or damaged child: a gray row naming the component. */
    function CardSkip(props) {
      const node = props.node;
      return h(
        'div',
        {
          className: 'dsvc-skip' + (node.type === 'broken' ? ' dsvc-skip-broken' : ''),
          role: 'note',
          'aria-label': node.type === 'broken'
            ? '损坏的 ' + (node.name || '组件') + '，已跳过'
            : '不支持的组件 ' + (node.name || '值') + '，已跳过',
        },
        node.name === null ? null : h('span', { className: 'dsvc-skip-name' }, node.name),
      );
    }

    const CARD_MIN_WIDTHS = { metric: '96px', chart: '260px', compare: '280px', options: '220px', confirm: '220px' };

    function cardNodeProps(props) {
      const copy = {};
      for (const name of Object.keys(props)) {
        if (name !== 'node') copy[name] = props[name];
      }
      return copy;
    }

    /** One normalized card node as React content. */
    function CardNode(props) {
      const node = props.node;
      const shared = cardNodeProps(props);
      switch (node.type) {
        case 'stack':
          return h(
            'div',
            { className: 'dsvc-stack' },
            node.children.map(function (child, index) {
              return h(CardNode, Object.assign({ key: 'c' + index, node: child }, shared));
            }),
          );
        case 'row':
          return h(
            'div',
            { className: 'dsvc-row' },
            node.children.map(function (child, index) {
              return h(
                'div',
                { key: 'w' + index, className: 'dsvc-row-cell', style: { '--dsvc-minw': CARD_MIN_WIDTHS[child.type] || '160px' } },
                h(CardNode, Object.assign({ node: child }, shared)),
              );
            }),
          );
        case 'text':
          return h(CardText, props);
        case 'metric':
          return h(CardMetric, props);
        case 'chart':
          return h(CardChart, props);
        case 'steps':
          return h(CardSteps, props);
        case 'callout':
          return h(CardCallout, props);
        case 'compare':
          return h(CardCompare, props);
        case 'options':
          return h(CardOptions, props);
        case 'confirm':
          return h(CardConfirm, props);
        default:
          return h(CardSkip, props);
      }
    }

    /** The raw source of a body that named a component but cannot parse. */
    function BrokenJsonCard(props) {
      const t = props.t;
      const sent = React.useState(false);
      const isSent = sent[0];
      const setSent = sent[1];
      return h(
        'figure',
        { className: 'dsv-cards', 'data-state': 'broken' },
        h('div', { className: 'dsv-cards-source' }, props.node.source),
        h(
          'button',
          {
            type: 'button',
            className: 'dsv-cards-resend',
            disabled: isSent,
            'aria-label': isSent ? '已请求重发' : '请求模型修正 JSON 后重发这块卡片',
            onClick: function () {
              if (isSent) return;
              if (deliverAnswer(props, RESEND_MESSAGE)) setSent(true);
            },
          },
          t('cardResend'),
        ),
      );
    }

    /**
     * The whole component-card figure: a title row and the normalized node
     * tree, with the interactive props threaded to the answer surfaces.
     */
    function CardView(props) {
      const node = props.node;
      if (node.type === 'broken-json') return h(BrokenJsonCard, props);
      const shared = {
        streaming: props.streaming === true,
        expired: props.expired === true,
        running: props.running === true,
        sendReply: props.sendReply,
        sessionId: props.sessionId,
        t: props.t,
        replyTitle: typeof node.title === 'string' ? node.title : '',
      };
      return h(
        'figure',
        { className: 'dsv-cards', 'data-state': 'ok' },
        node.title === null ? null : h('div', { className: 'dsv-cards-title' }, node.title),
        h(
          'div',
          { className: 'dsv-cards-body' },
          h(CardNode, Object.assign({ node: node }, shared)),
        ),
      );
    }

    /**
     * The outer dsh-ui fence layer: a body that parses to component objects
     * renders as a card here; a top-level chart, an unidentified body, or an
     * over-limit body falls through to the inner layers via props.children.
     */
    function CardFenceLayer(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      const running = useRunning(props);
      try {
        const parsed = parseDshUiCards(props.code, { streaming: Boolean(props.streaming) });
        if (parsed.status === 'ok') {
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(CardView, Object.assign({}, props, { node: parsed.node, t: t, running: running })),
          );
        }
        if (parsed.status === 'incomplete') {
          return h('div', { className: 'dsv-cards-skeleton', 'aria-busy': true });
        }
      } catch (error) {
        console.error('[dsh-visualizer] card fence failed:', error);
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
      inject: ['slots', 'locale', 'sessions'],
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
              { name: FENCE, key: FENCE_KEY, id: 'dsh-visualizer/fence/dsh-ui', locale: NS, order: 0 },
              ChartFenceLayer,
            );
          });
        }, 'dsh-visualizer: chart fence');

        const sendCardReply = makeCardSender(ctx);
        const CardFenceRow = function CardFenceRow(props) {
          return h(CardFenceLayer, Object.assign({}, props, { sendReply: sendCardReply }));
        };

        ctx.effect(function () {
          return ctx.slots.inject(FENCE, function () {
            return ctx.slots.register(
              // Nested outside the chart layer: hoc layers nest by ascending
              // order, lowest outermost, and the chart layer sits at 0.
              { name: FENCE, key: FENCE_KEY, id: 'dsh-visualizer/fence/dsh-ui-cards', locale: NS, order: -100 },
              CardFenceRow,
            );
          });
        }, 'dsh-visualizer: card fence');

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
