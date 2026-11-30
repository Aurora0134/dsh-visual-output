import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../index.js';

function harness(config = {}) {
  const tools = [];
  const sections = [];
  const ctx = {
    tools: {
      register(definition, options) {
        tools.push({ definition, options });
      },
      get(name) {
        const entry = tools.find((candidate) => candidate.definition.name === name);
        if (entry === undefined) return undefined;
        if (typeof entry.options?.when === 'function' && !entry.options.when()) return undefined;
        return entry.definition;
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section);
      },
    },
    on() {},
    get(name) {
      if (name === 'agents') return { turnBoundaryOf: () => ({ lastTurn: 1 }) };
      return undefined;
    },
  };
  apply(ctx, config);
  const byName = (name) => tools.find((entry) => entry.definition.name === name).definition;
  return { tools, sections, byName };
}

test('registers the guide tool and the routing prompt section', () => {
  const h = harness();
  assert.deepEqual(h.tools.map((entry) => entry.definition.name), ['visual_guide']);
  assert.equal(h.sections.length, 3);
  const text = h.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(text.includes('dsh-ui'), true);
  assert.equal(text.includes('dsh-visual'), true);
  assert.equal(text.includes('visual_guide'), true);
  assert.equal(text.includes('show_visual'), false);
});

test('registers the ui-cards prompt section with the component guidance', () => {
  const h = harness();
  const section = h.sections.find((candidate) => candidate.name === 'ui-cards');
  assert.equal(typeof section, 'object');
  assert.equal(section.order, 2901);
  const text = section.text();
  assert.equal(text.includes('dsh-ui 指标卡代码块'), true);
  assert.equal(text.includes('ask_user_question'), true);
  assert.equal(text.includes('stack 组合 metric/text/callout'), true);
  assert.equal(text.includes('options 卡'), true);
});

test('card guidance can be turned off without touching the routing section', () => {
  const off = harness({ cards: false });
  const section = off.sections.find((candidate) => candidate.name === 'ui-cards');
  assert.equal(section.text(), '');
  const routing = off.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(routing.includes('dsh-ui'), true);
});

test('disabling the plugin empties the card guidance too', () => {
  const off = harness({ enabled: false });
  const section = off.sections.find((candidate) => candidate.name === 'ui-cards');
  assert.equal(section.text(), '');
});

test('chart guidance can be turned off', () => {
  const h = harness({ charts: false });
  const text = h.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(text.includes('dsh-ui'), false);
  assert.equal(text.includes('dsh-visual'), true);
});

test('visual guidance follows the guide tool availability', () => {
  const off = harness({ enabled: false });
  const text = off.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(text.includes('dsh-visual'), false);
});

test('config can disable the guide tool', () => {
  const h = harness({ enabled: false });
  assert.equal(h.tools[0].options.when(), false);
});

test('guide returns the six sections', () => {
  const h = harness();
  const guide = h.byName('visual_guide').execute({}, {});
  for (const heading of ['## Canvas', '## Color', '## Typography', '## Spacing and strokes', '## Scenarios', '## Hard limits']) {
    assert.equal(guide.includes(heading), true, heading);
  }
  assert.equal(guide.includes('show_visual'), false);
});

test('registers the mermaid prompt section with the approved guidance', () => {
  const h = harness();
  const section = h.sections.find((candidate) => candidate.name === 'mermaid-fence');
  assert.equal(typeof section, 'object');
  assert.equal(section.order, 2902);
  assert.equal(
    section.text(),
    '解释流程或实体关系时优先 dsh-visual 围栏（离线、像素可控）；节点超过约 12 个或用户指定 mermaid 时输出 mermaid 围栏（联网渲染、离线显示源码）。',
  );
  assert.equal(h.sections.map((candidate) => candidate.order).join(','), '2900,2901,2902');
});

test('mermaid guidance can be turned off without touching the other sections', () => {
  const off = harness({ mermaid: false });
  const section = off.sections.find((candidate) => candidate.name === 'mermaid-fence');
  assert.equal(section.text(), '');
  const routing = off.sections[0].text({ scope: undefined, toolSet: undefined });
  assert.equal(routing.includes('dsh-visual'), true);
  const cards = off.sections.find((candidate) => candidate.name === 'ui-cards');
  assert.equal(cards.text().includes('指标卡'), true);
});

test('disabling the plugin empties the mermaid guidance too', () => {
  const off = harness({ enabled: false });
  const section = off.sections.find((candidate) => candidate.name === 'mermaid-fence');
  assert.equal(section.text(), '');
});
