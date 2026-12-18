/**
 * Host half of dsh-visual-output.
 *
 * One tool and four Markdown fences, all rendered by the Client:
 *   visual_guide  - returns the design contract the model should follow
 *   dsh-ui fence  - the Client draws a data chart or a component card from a
 *                   dsh-ui code block
 *   dsh-visual fence - the Client draws an SVG card from a dsh-visual code block
 *   mermaid fence - the Client renders a Mermaid diagram by loading the
 *                   engine from a CDN at view time; offline it shows the source
 *
 * The SVG travels as reply Markdown: the model writes one ```dsh-visual fence
 * whose body is a complete SVG document, and the message itself is the
 * persisted source, so the card renders at the fence position after a refresh
 * without any tool call or attachment. The Client re-validates the strict
 * whitelist on every render; this path has no Host validation and no
 * per-turn quota, which is the accepted trade-off for model-controlled
 * placement inside the reply. The legacy show_visual toolview still renders
 * in the Client for conversations recorded before this change.
 */
import { GUIDE } from './src/guide.js';

export const name = 'dsh-visual-output';
export const inject = ['tools', 'systemPrompt'];

const GUIDE_TOOL = 'visual_guide';
const SECTION_ORDER = 2900;

const GUIDE_DESCRIPTION = [
  'Return the design guide for dsh-visual reply fences: canvas and safe area, the palette, the three type sizes, spacing and stroke rules, supported scenarios, and the hard security/limit rules.',
  '',
  'Call this before the first dsh-visual fence in a conversation, and again if the user asks for a different visual style. It returns text only; it does not draw anything.',
].join('\n');

const ROUTING_INTRO =
  '用户指定呈现格式时遵从指定。否则，一句话能说清就用文字，需要逐项查精确值就用表格。';

const CHART_GUIDANCE = [
  '比较类别、展示有序趋势或部分占比时，在结论附近输出一个 `dsh-ui` 图表代码块。只写有依据的数据；不要为成图补造数值。',
  '',
  '图表 kind 取 `bar`（柱状）、`hbar`（横向柱状）、`line`（折线）或 `donut`（环形，单组非负数值）；`series` 的 `values` 与 `categories` 一一对应，缺失点位用 `null`。',
  '',
  '```dsh-ui',
  '{"type":"chart","kind":"line","title":"请求耗时","unit":"ms","categories":["周一","周二","周三"],"series":[{"name":"中位数","values":[120,95,110]}]}',
  '```',
].join('\n');

const VISUAL_GUIDANCE = [
  '解释流程、实体关系或界面布局时，在回复正文需要插图的位置写一个 `dsh-visual` 代码块：语言词后写一行标题，块体是一份完整 SVG 文档，客户端会把它渲染成图片卡片。',
  '',
  '```dsh-visual',
  '请求耗时分布',
  '<svg viewBox="0 0 720 320" xmlns="http://www.w3.org/2000/svg"><rect x="40" y="40" width="640" height="240" rx="8" fill="#f6f8fa" stroke="#d0d7de" stroke-width="1"/></svg>',
  '```',
  '',
  '不要在正文里另写 svg、xml 之类的语言名。',
  '',
  '绘图前先调用 `visual_guide` 读取画布、配色与硬性限制。同一组信息只画一次，每轮最多 3 张；用户没有图、或一句话和表格能说清时，不要画。',
].join('\n');

const CARDS_GUIDANCE =
  '给出关键数字结论时，在结论附近输出 dsh-ui 指标卡代码块（单项示例 {"type":"metric","label":"通过率","value":"98%"}，可选 caption 和 tone。多项用 stack 组合 metric/text/callout，放在 children 数组中）。计划进度用 steps、方案对比用 compare、风险提示用 callout（tone: good/warn/bad/info）。需要用户决策时调用 ask_user_question 工具。';

const MERMAID_GUIDANCE =
  '解释流程或实体关系时优先 dsh-visual 围栏（离线、像素可控）；节点超过约 12 个或用户指定 mermaid 时输出 mermaid 围栏（联网渲染、离线显示源码）。';

/**
 * Register the Host half.
 * @param {object} ctx Cordis context
 * @param {object} [config] Loader row config
 */
export function apply(ctx, config = {}) {
  const enabled = config.enabled !== false;
  const charts = config.charts !== false;
  const cards = config.cards !== false;
  const mermaid = config.mermaid !== false;

  // 0.3.0 dropped the step-time tool condition (`register(tool, { when })`), so
  // the switch is the registration itself: no row means no tool and no guidance.
  if (enabled) {
    ctx.effect(() => ctx.tools.register({
      name: GUIDE_TOOL,
      description: GUIDE_DESCRIPTION,
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      isConcurrencySafe: () => true,
      execute() {
        return GUIDE;
      },
    }), 'dsh-visualizer: visual_guide tool');
  }

  ctx.systemPrompt.section({
    name: 'visual-fence',
    order: SECTION_ORDER,
    text: ({ scope }) => {
      const parts = [ROUTING_INTRO];
      if (charts) parts.push(CHART_GUIDANCE);
      if (ctx.tools.get(GUIDE_TOOL, scope) !== undefined) parts.push(VISUAL_GUIDANCE);
      return parts.length > 1 ? parts.join('\n\n') : '';
    },
  });

  ctx.systemPrompt.section({
    name: 'ui-cards',
    order: SECTION_ORDER + 1,
    text: () => (enabled && cards ? CARDS_GUIDANCE : ''),
  });

  ctx.systemPrompt.section({
    name: 'mermaid-fence',
    order: SECTION_ORDER + 2,
    text: () => (enabled && mermaid ? MERMAID_GUIDANCE : ''),
  });
}
