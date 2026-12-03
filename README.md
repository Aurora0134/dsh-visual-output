# dsh-visual-output

DeepSeek Harness（DSH）的可视化输出插件：让模型在对话回复中直接绘制 SVG 示意图、数据图表和组件卡片，图形内联显示在消息正文里，而不是文件卡片或下载链接。

插件由两部分组成：

- **Host 端**（`index.js`）：注册一个 `visual_guide` 工具（返回设计规范），并向系统提示词注入图表、示意图、组件卡片和 Mermaid 的使用指引。
- **Client 端**（`client.js`）：在 Web 界面注册 Markdown 栅栏渲染器，把 `dsh-visual`、`dsh-ui`、`mermaid` 三种代码块渲染成卡片；历史会话中旧 `show_visual` 工具调用的记录也照常渲染。

消息正文本身就是图形的持久化来源：刷新页面后卡片在原位重建，不需要再次调用工具，也不依赖附件。

## 核心能力

| 能力 | 形式 | 说明 |
| --- | --- | --- |
| 设计规范 | `visual_guide` 工具 | 返回画布、配色、字号、间距与安全限制，模型先读指南再画图 |
| SVG 示意图 | `dsh-visual` 栅栏 | 块体是一份完整 SVG 文档，在栅栏所在位置渲染为图片卡片 |
| 数据图表 | `dsh-ui` 栅栏 | 块体解析为一个 chart 对象时渲染为柱状、横向柱状、折线或环形图 |
| 组件卡片 | `dsh-ui` 栅栏 | 指标卡、步骤、对比、提示等静态结构化卡片 |
| Mermaid 图 | `mermaid` 栅栏 | 联网时由 Mermaid 引擎渲染，离线时显示源码 |

适配场景：流程图、架构图、界面草图、数据对比、进度与结论摘要。`dsh-ui` 栅栏同时兼容 genui 方言的组件写法，会映射到本插件的卡片词汇渲染。

## 安装与加载

本插件是一个标准的 DSH（Cordis）插件包：

```bash
npm install dsh-visual-output
```

安装后由 DSH 的插件机制加载，包内声明了所需的全部入口：

- `package.json` 的 `exports` 暴露 Host 入口 `./index.js` 与 Client 入口 `./client.js`；
- `dsh.bundle.patch` 指向 `cordis.patch.yml`，向 Host 的插件表插入本插件的加载行（默认启用）；
- `dsh.client` 声明 Web 平台的 Client 模块，随页面加载立即生效。

加载行支持以下配置项（省略时均为 `true`）：

```yaml
config:
  enabled: true   # 总开关；为 false 时不注册工具与提示词
  charts: true    # 是否注入 dsh-ui 图表指引
  cards: true     # 是否注入 dsh-ui 组件卡片指引
  mermaid: true   # 是否注入 mermaid 栅栏指引
```

注意：配置只控制是否向模型注入对应指引；Client 端的栅栏渲染器始终注册。

## visual_guide 使用约定

模型在会话中第一次写 `dsh-visual` 栅栏之前，应先调用 `visual_guide`；用户要求更换视觉风格时再次调用。该工具只返回文本，不绘制任何内容。

指南的要点（以工具返回为准）：

- **画布**：`viewBox="0 0 720 H"`，H 取 240–720；安全区 x 范围 40–680。
- **配色**：一套固定的主色板（蓝、青、琥珀、红、紫等）加中性色；单图最多三种主色，结构元素用中性色；只允许 hex/rgb/hsl 字面量或本 SVG 内定义的渐变，禁止 CSS 变量与外部引用。
- **字号**：只有 16（标题）、13（正文）、11（注释）三档；字重只有 400 与 600。
- **场景**：流程/架构图（diagram）、界面草图（mockup）、简单装饰插图（art）；不支持交互场景。
- **硬性限制**：见下文「图表类型与限制」。

## 示例

### dsh-visual：SVG 示意图

语言词后写卡片标题，块体是一份完整的 SVG 文档：

```dsh-visual 流程总览
<svg viewBox="0 0 720 320" xmlns="http://www.w3.org/2000/svg">
  <rect x="40" y="120" width="180" height="64" rx="8" fill="#eef4ff" stroke="#2563eb"/>
  <text x="60" y="158" font-size="13" fill="#1f2328">请求进入</text>
  <path d="M220 152h120" stroke="#57606a" stroke-width="1" stroke-linecap="round"/>
  <polygon points="340,148 350,152 340,156" fill="#57606a"/>
  <rect x="350" y="120" width="180" height="64" rx="8" fill="#f6f8fa" stroke="#d0d7de"/>
  <text x="370" y="158" font-size="13" fill="#1f2328">校验与渲染</text>
</svg>
```

（以上均为假设性示例数据。）

### dsh-ui：数据图表

```dsh-ui
{"type":"chart","kind":"line","title":"请求耗时","unit":"ms","categories":["周一","周二","周三"],"series":[{"name":"中位数","values":[120,95,110]}]}
```

### dsh-ui：组件卡片

```dsh-ui
{"type":"stack","items":[
  {"type":"metric","label":"本周构建成功率","value":"98.2%","tone":"good"},
  {"type":"callout","tone":"warn","content":"周五有一次失败重试，已自动恢复。"}
]}
```

可用的组件类型：`metric`（指标）、`text`（文本）、`steps`（计划进度）、`compare`（方案对比）、`callout`（提示，tone 取 `good`/`warn`/`bad`/`info`）、`stack`/`row`（纵向/横向组合）。

`options`（选项）与 `confirm`（确认）两种决策卡片已不再支持，插件不再提供卡片点击回传行为：单独的 `options`/`confirm` 对象（或仅含这两种类型的栅栏）退回原始代码块显示；嵌在 `stack`/`row` 组合内时其余组件照常渲染，该位置显示不支持项的占位提示。

## 图表类型与限制

### 图表

- `kind` 取 `bar`（柱状）、`hbar`（横向柱状）、`line`（折线）、`donut`（环形）；常见别名会被归一化（如 `column`→`bar`、`pie`→`donut`）。
- `series` 的 `values` 与 `categories` 按位置一一对应，缺失点位用 `null`（折线图留空档）。
- `donut` 只接受一组非负数值且总和为正。
- JSON 容错仅限语法层面：注释与尾逗号会被修复；数据错误不做猜测，整块退回原始代码块。
- 上限：单个栅栏 16 KiB、最多 6 组 series、每组最多 60 个数据点；超限同样退回原始代码块。
- 颜色、坐标轴、刻度、图例与悬浮提示由客户端计算，图表配色跟随界面主题。

### SVG 示意图

- 只接受白名单 SVG：允许 `svg`、`g`、`path`、`rect`、`circle`、`ellipse`、`line`、`polyline`、`polygon`、`text`、`tspan`、`defs`、`linearGradient`、`radialGradient`、`stop`。
- 拒绝 `href`/`xlink:href`/`style`/`class` 属性、事件属性，以及 `<script>`、`<use>`、`<image>`、`<foreignObject>`、动画元素等。
- 上限：单图源码 24 KB、1500 个节点、嵌套 32 层、单个文本节点 200 字符；校验失败整块退回原始代码块。

## 安全与降级行为

- SVG 的解析与白名单校验在浏览器端、每次渲染时重新执行，不信任任何已持久化的内容；解析结果只构造成 React 元素，全程不使用 DOMParser 或 HTML 注入。
- `dsh-visual` 栅栏路径没有 Host 端校验与每轮配额，这是为了换取「模型自选插图位置」的既定取舍；「每轮最多 3 张」只是提示词层面的约定。
- Mermaid 是唯一的标记注入点：注入的是 Mermaid 引擎在 `securityLevel: 'strict'` 下自行产出的 SVG，而非模型书写的标记；引擎从 CDN 链加载（npmmirror → jsdelivr → unpkg，固定版本 11.4.1），加载失败时降级为显示源码与离线提示。
- 流式输出期间，未完整的栅栏显示骨架占位；内容完整且可解析时立即渲染；已结束但校验失败的栅栏保留原始代码块。
- 已识别的组件卡片 JSON 无法解析时，仍在卡片内显示原始源码（不再提供重发按钮）。
- 渲染过程中的异常被卡片级错误边界捕获，不会打断整条消息。

## 开发与构建

```bash
npm run build   # 重新生成 client.js
```

- `src/normalize.js`（SVG 白名单解析）、`src/chart.js`（图表解析与几何）、`src/cards.js`（组件卡片解析）是唯一事实来源；`client.js` 由 `scripts/build-client.mjs` 把三者内联进 `src/client-template.js` 生成，请勿手工编辑。
- 修改流程：改 `src/` 源码 → 重新构建 `client.js` → 刷新页面验证。

## 目录结构

```
├── index.js                 # Host 端：visual_guide 工具与系统提示词注入
├── client.js                # Client 端（构建产物，勿手改）
├── cordis.patch.yml         # 插件加载行声明
├── src/
│   ├── guide.js             # visual_guide 返回的设计规范
│   ├── normalize.js         # SVG 白名单解析器
│   ├── chart.js             # dsh-ui 图表解析与几何
│   ├── cards.js             # dsh-ui 组件卡片解析
│   └── client-template.js   # Client 端模板（栅栏注册、渲染、Mermaid 加载）
├── scripts/build-client.mjs # client.js 构建脚本
├── locale/                  # 中英文案
└── docs/DETAIL.md           # 功能详解
```

## 已知限制

- SVG 卡片使用固定浅色画布，图内颜色不跟随深色主题（图表配色则跟随主题）。
- SVG 卡片不做导出、不做交互。
- Mermaid 渲染需要联网；离线环境只显示源码。
- 插件界面文案提供中文与英文两种语言。

## 许可证

MIT
