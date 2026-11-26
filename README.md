# dsh-visualizer

Inline visuals for DeepSeek Harness conversations.

Two Host tools, one Markdown fence, and one Client renderer:

- `visual_guide` returns the design contract (canvas, palette, type, spacing, limits).
- `show_visual` validates a complete SVG string and renders it as a card under the tool call.
- A `dsh-ui` fence holding exactly one chart object renders as a data chart inside the message body.
- The Client registers `tool.call.toolview` with `key: 'show_visual'` and
  `conversation.chat.markdown.fence` with `key: 'dsh-ui'`. The SVG parser uses a strict
  element/attribute whitelist and builds React elements; no HTML injection, no DOMParser.

## Charts

A `dsh-ui` fence whose body parses to exactly one chart object renders as a chart. Anything
else — broken JSON, another dialect, over-limit data — keeps the original code block.

Example:

```dsh-ui
{"type":"chart","kind":"line","title":"请求耗时","unit":"ms","categories":["周一","周二","周三"],"series":[{"name":"中位数","values":[120,95,110]}]}
```

- Kinds: `bar`, `hbar`, `line`, `donut`. `values` aligns with `categories` positionally; a missing
  point is `null` (a line chart leaves a gap). `donut` takes one non-negative series with a
  positive sum.
- JSON tolerance is syntax-only: comments and trailing commas are repaired; data errors degrade
  to the original code block.
- Limits: 16 KiB per fence, 6 series, 60 points per series; over the limit keeps the code block.
- Colors, axes, ticks, legends, and tooltips are computed in the client. Hovering or focusing a
  column reads the exact values; donut values also appear in the legend beside the ring.
- While the reply streams, a fence that already names a chart but is not parseable yet shows a
  text-free placeholder; a complete chart renders as soon as it parses.

## Development

```bash
node scripts/build-client.mjs   # regenerate client.js from src/normalize.js + src/chart.js + src/client-template.js
npm test                         # host, client, chart, and parser tests
```

`src/normalize.js` and `src/chart.js` are the sources of truth: the Client build inlines both.
Edit them, run the tests, rebuild `client.js`, then reload the page.

## Limits

SVG: 24 KB and 1500 nodes per visual, three visuals per turn, fixed light canvas.
Charts: 16 KiB per fence, 6 series, 60 points, theme-aware colors.

## Version control

本仓库为本地个人项目：仅本地 git 版本控制，不设远端。
