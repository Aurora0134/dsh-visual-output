# dsh-visualizer

Inline visuals for DeepSeek Harness conversations.

One Host tool, two Markdown fences, and one Client package:

- `visual_guide` returns the design contract (canvas, palette, type, spacing, limits).
- A `dsh-visual` fence holding one complete SVG document renders as a card at the fence
  position inside the reply: the model writes the SVG directly where the picture belongs,
  and the message itself is the persisted source, so the card rebuilds after a refresh with
  no tool call and no attachment. This is the placement-controlled path; the retired
  `show_visual` tool still renders in the Client for conversations recorded before it.
- A `dsh-ui` fence holding exactly one chart object renders as a data chart inside the
  message body.
- The Client registers `tool.call.toolview` with key `show_visual` (legacy rows) and
  `conversation.chat.markdown.fence` entries with keys `dsh-ui` and `dsh-visual`. The
  SVG parser uses a strict element/attribute whitelist and builds React elements; no HTML
  injection, no DOMParser.

## Drawing a visual

The model calls `visual_guide` once, then writes a fenced block at the position the
picture should occupy:

```dsh-visual 流程总览
<svg viewBox="0 0 720 320" xmlns="http://www.w3.org/2000/svg">
  <!-- one complete SVG document, whitelist-validated in the browser -->
</svg>
```

The info word after `dsh-visual` is the card title. While the reply streams, an unparsed
body shows the preparing skeleton; a complete document renders as soon as it parses; a
settled body that fails validation keeps the original code block.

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
- Colors, axes, ticks, legends, and tooltips are computed in the client. Hovering or focusing
  a column reads the exact values; donut values also appear in the legend beside the ring.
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

SVG: 24 KB and 1500 nodes per visual, fixed light canvas; validation runs in the browser with
the same whitelist the old tool enforced on the Host. The fence path has no Host-side gate and
no per-turn quota; three visuals per turn is prompt-level guidance only. Charts: 16 KiB per
fence, 6 series, 60 points, theme-aware colors.

## Version control

本仓库为本地个人项目：仅本地 git 版本控制，不设远端。
